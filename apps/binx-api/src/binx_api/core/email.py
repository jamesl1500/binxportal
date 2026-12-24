import asyncio
import json
import logging
import time
import uuid
from dataclasses import dataclass
from email.message import EmailMessage
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

from binx_api.core.config import get_settings
from binx_api.core.email_templates import render_html
from binx_api.core.errors import capture_error

logger = logging.getLogger("binx_api.email")
settings = get_settings()

_ses_client = None


def _get_ses_client():
    global _ses_client
    if _ses_client is None:
        _ses_client = boto3.client("ses", region_name=settings.aws_region)
    return _ses_client


def _recipient_allowed(to: str) -> bool:
    # See core/config.py's ses_allowed_recipients — unset allows everyone.
    if not settings.ses_allowed_recipients:
        return True
    address = to.strip().lower()
    for entry in settings.ses_allowed_recipients.split(","):
        entry = entry.strip().lower()
        if entry and (address == entry or (entry.startswith("@") and address.endswith(entry))):
            return True
    return False


@dataclass(frozen=True)
class EmailAttachment:
    file_name: str
    content: bytes
    mime_type: str = "application/octet-stream"


def _raw_message(*, to: str, subject: str, body: str, html: str | None, attachments: list[EmailAttachment]) -> bytes:
    """A MIME message for SES SendRawEmail, the only SES call that carries
    attachments: text + HTML alternatives, then each file."""
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = settings.ses_from_email
    message["To"] = to
    if settings.ses_reply_to:
        message["Reply-To"] = settings.ses_reply_to
    message.set_content(body)
    if html:
        message.add_alternative(html, subtype="html")
    for item in attachments:
        maintype, _, subtype = item.mime_type.partition("/")
        message.add_attachment(
            item.content, maintype=maintype, subtype=subtype or "octet-stream", filename=item.file_name
        )
    return message.as_bytes()


def _write_outbox(*, to: str, subject: str, body: str) -> None:
    """Dev/E2E only (settings.email_outbox_dir, with SES off): one JSON file
    per email, named so they sort by time."""
    if not settings.email_outbox_dir:
        return
    folder = Path(settings.email_outbox_dir)
    try:
        folder.mkdir(parents=True, exist_ok=True)
        name = f"{time.time_ns()}-{uuid.uuid4().hex[:8]}.json"
        (folder / name).write_text(json.dumps({"to": to, "subject": subject, "body": body}), encoding="utf-8")
    except OSError:
        logger.warning("Couldn't write the email outbox file in %s", folder)


async def send_email(
    *, to: str, subject: str, body: str, html: str | None = None, attachments: list[EmailAttachment] | None = None
) -> None:
    """Sends via Amazon SES when configured (``SES_FROM_EMAIL`` set) — the
    boto3 call is sync, so it runs in a thread rather than blocking the event
    loop. Unset (every dev/test environment) just logs, same as before —
    see core/config.py's ``ses_from_email``.

    ``html`` is optional so a caller can still send a text-only message, but
    every ``send_*_email`` below provides one — a plain-text-only message is
    exactly the kind of body spam filters weight against a sender's
    reputation, and `Body.Html` + `Body.Text` together is what lets a mail
    client pick whichever it renders best. ``Destination.ToAddresses`` takes
    a list but is always called with exactly one recipient here — see each
    ``send_*_email``'s docstring for why (this app never discloses one
    recipient's address to another in the same message).

    ``settings.ses_reply_to``, when set, routes replies somewhere a person
    actually reads rather than the ``noreply@`` sending address (which has no
    inbox) — see core/config.py's docstring on it for the message this
    protects against.

    Fails soft: a delivery error is logged, not raised. The action that
    triggered the email (signup, an invite, ...) already succeeded on its
    own terms by the time this runs, and every one-shot link this app sends
    already has its own resend path (e.g. ``resend_verification``) — so a
    transient SES hiccup shouldn't turn into a 500 for something unrelated.
    """
    if not settings.ses_from_email:
        logger.info("EMAIL to=%s subject=%s\n%s", to, subject, body)
        _write_outbox(to=to, subject=subject, body=body)
        return
    if not _recipient_allowed(to):
        logger.info("EMAIL (not in SES_ALLOWED_RECIPIENTS, not sent) to=%s subject=%s\n%s", to, subject, body)
        return
    if attachments:
        raw = _raw_message(to=to, subject=subject, body=body, html=html, attachments=attachments)
        try:
            await asyncio.to_thread(
                _get_ses_client().send_raw_email,
                Source=settings.ses_from_email,
                Destinations=[to],
                RawMessage={"Data": raw},
            )
        except ClientError as exc:
            logger.warning("Failed to send email to=%s subject=%s", to, subject)
            await capture_error(exc, tags={"upstream": "ses"}, context={"subject": subject})
        return
    message_body: dict = {"Text": {"Data": body, "Charset": "UTF-8"}}
    if html:
        message_body["Html"] = {"Data": html, "Charset": "UTF-8"}
    kwargs: dict = {
        "Source": settings.ses_from_email,
        "Destination": {"ToAddresses": [to]},
        "Message": {"Subject": {"Data": subject, "Charset": "UTF-8"}, "Body": message_body},
    }
    if settings.ses_reply_to:
        kwargs["ReplyToAddresses"] = [settings.ses_reply_to]
    try:
        await asyncio.to_thread(_get_ses_client().send_email, **kwargs)
    except ClientError as exc:
        # A warning, not an error: capture_error has already reported it, and
        # an ERROR line would become a second Sentry event.
        logger.warning("Failed to send email to=%s subject=%s", to, subject)
        # The subject, not the recipient: an address is personal data and
        # Sentry/the error log don't need it to show the failure.
        await capture_error(exc, tags={"upstream": "ses"}, context={"subject": subject})


async def send_verification_email(*, to: str, token: str, portal_invite_token: str | None = None) -> None:
    # The frontend looks the account's email up from the token via GET
    # /auth/verify-email, so only the token needs to be in the link.
    link = f"{settings.frontend_url}/auth/verify-email?token={token}"
    if portal_invite_token:
        # Carries a pending client-portal invite through verification, so
        # signup -> verify-email -> back to /auth/portal-invite never
        # detours through staff onboarding. See verify-email/actions.ts.
        # A client verifies on the portal's own auth pages, not the staff ones.
        link = f"{settings.frontend_url}/portal/verify-email?token={token}&portal_invite={portal_invite_token}"
    await send_email(
        to=to,
        subject="Verify your Binx Portal account",
        body=f"Click to verify your account: {link}",
        html=render_html(
            heading="Verify your account",
            paragraphs=["One click confirms this is really you, so you can finish setting up Binx Portal."],
            cta_label="Verify email",
            cta_url=link,
        ),
    )


async def send_password_reset_email(*, to: str, token: str, portal: bool = False) -> None:
    # ``portal`` — the account is a client-portal contact, so the link lands
    # on the portal's own reset page rather than the staff one.
    link = f"{settings.frontend_url}/{'portal' if portal else 'auth'}/reset-password?token={token}"
    await send_email(
        to=to,
        subject="Reset your Binx Portal password",
        body=f"Click to reset your password: {link}",
        html=render_html(
            heading="Reset your password",
            paragraphs=["We got a request to reset your password. If that wasn't you, you can ignore this email."],
            cta_label="Reset password",
            cta_url=link,
        ),
    )


async def send_email_change_email(*, to: str, token: str) -> None:
    # Sent to the NEW address (not the account's current one) — confirming
    # from here proves the account holder actually controls it.
    link = f"{settings.frontend_url}/auth/confirm-email?token={token}"
    await send_email(
        to=to,
        subject="Confirm your new Binx Portal email",
        body=f"Click to confirm this email change: {link}",
        html=render_html(
            heading="Confirm your new email",
            paragraphs=["Confirming here finishes switching your Binx Portal account over to this address."],
            cta_label="Confirm email",
            cta_url=link,
        ),
    )


def build_invite_accept_url(token: str) -> str:
    return f"{settings.frontend_url}/auth/accept-invite?token={token}"


async def send_agency_invitation_email(*, to: str, agency_name: str, inviter_name: str, token: str) -> None:
    link = build_invite_accept_url(token)
    await send_email(
        to=to,
        subject=f"{inviter_name} invited you to join {agency_name} on Binx Portal",
        body=f"Click to accept the invitation: {link}",
        html=render_html(
            heading=f"You're invited to {agency_name}",
            paragraphs=[f"{inviter_name} invited you to join {agency_name}'s team on Binx Portal."],
            cta_label="Accept invitation",
            cta_url=link,
        ),
    )


def build_portal_invite_accept_url(token: str) -> str:
    return f"{settings.frontend_url}/auth/portal-invite?token={token}"


async def send_client_invitation_email(
    *, to: str, agency_name: str, client_name: str, inviter_name: str, token: str
) -> None:
    link = build_portal_invite_accept_url(token)
    await send_email(
        to=to,
        subject=f"{inviter_name} invited you to {agency_name}'s client portal",
        body=(
            f"{inviter_name} at {agency_name} has given you portal access for {client_name} — "
            f"you'll be able to follow project progress, view and pay invoices, and message the team.\n\n"
            f"Click to accept: {link}"
        ),
        html=render_html(
            heading=f"You're invited to {agency_name}'s client portal",
            paragraphs=[
                f"{inviter_name} at {agency_name} has given you portal access for {client_name}.",
                "You'll be able to follow project progress, view and pay invoices, and message the team.",
            ],
            cta_label="Accept invitation",
            cta_url=link,
        ),
    )


async def send_invoice_issued_email(
    *,
    to: str,
    agency_name: str,
    invoice_number: str,
    amount_due: str,
    due_date: str,
    portal_url: str | None = None,
) -> None:
    # ``portal_url`` is set when the recipient has a portal login for this
    # client: the invoice is a click away there, with online payment when
    # the agency takes it. Anyone else gets a plain notice: they have nowhere
    # to click through to.
    closing = (
        f"View it in your client portal: {portal_url}"
        if portal_url
        else "Your account manager will follow up with payment details."
    )
    await send_email(
        to=to,
        subject=f"Invoice {invoice_number} from {agency_name}",
        body=(
            f"{agency_name} has issued invoice {invoice_number}.\n"
            f"Amount due: {amount_due}\n"
            f"Due date: {due_date}\n\n"
            f"{closing}"
        ),
        html=render_html(
            heading=f"Invoice {invoice_number} from {agency_name}",
            paragraphs=[
                f"{agency_name} has issued invoice {invoice_number}.",
                f"Amount due: {amount_due}",
                f"Due date: {due_date}",
                *([] if portal_url else [closing]),
            ],
            cta_label="View invoice" if portal_url else None,
            cta_url=portal_url,
        ),
    )


async def send_invoice_payment_failed_email(
    *, to: str, agency_name: str, invoice_number: str, amount: str, pay_url: str | None
) -> None:
    """A payment that looked submitted (e.g. a bank debit) was turned down
    later. ``pay_url`` is the page they paid from."""
    failed = f"Your payment of {amount} to {agency_name} for invoice {invoice_number} didn't go through."
    next_step = "The invoice is still unpaid. You can try again, or use a different payment method."
    await send_email(
        to=to,
        subject=f"Your payment for invoice {invoice_number} didn't go through",
        body=f"{failed}\n{next_step}" + (f"\n\nPay again: {pay_url}" if pay_url else ""),
        html=render_html(
            heading="Your payment didn't go through",
            paragraphs=[failed, next_step],
            cta_label="Pay again" if pay_url else None,
            cta_url=pay_url,
        ),
    )


async def send_meeting_scheduled_email(
    *, to: str, agency_name: str, title: str, starts_at_local: str, location: str | None
) -> None:
    # starts_at_local is pre-formatted by the caller in the agency's own
    # timezone (see meetings/service.py) — this function never does its own
    # timezone math, same convention as every other pre-formatted value here.
    paragraphs = [f"{agency_name} scheduled a meeting with you.", title, f"When: {starts_at_local}"]
    if location:
        paragraphs.append(f"Where: {location}")
    paragraphs.append("You can view or cancel this meeting from your client portal.")
    await send_email(
        to=to,
        subject=f"Meeting scheduled: {title}",
        body=(
            f"{agency_name} scheduled a meeting with you.\n\n"
            f"{title}\n"
            f"When: {starts_at_local}\n" + (f"Where: {location}\n" if location else "") + "\n"
            "You can view or cancel this meeting from your client portal."
        ),
        html=render_html(heading=f"Meeting scheduled: {title}", paragraphs=paragraphs),
    )


async def send_meeting_cancelled_email(*, to: str, agency_name: str, title: str, starts_at_local: str) -> None:
    await send_email(
        to=to,
        subject=f"Meeting cancelled: {title}",
        body=(f"A meeting with {agency_name} has been cancelled.\n\n{title}\nWas scheduled for: {starts_at_local}"),
        html=render_html(
            heading=f"Meeting cancelled: {title}",
            paragraphs=[
                f"A meeting with {agency_name} has been cancelled.",
                title,
                f"Was scheduled for: {starts_at_local}",
            ],
        ),
    )


async def send_kickoff_sent_email(*, to: str, agency_name: str, project_name: str, kickoff_title: str) -> None:
    # No link, same reasoning as send_invoice_issued_email — a portal
    # contact already sees a live "kickoff" tab at /portal/projects/... once
    # they sign in, so this is just the notice that it's ready for them.
    await send_email(
        to=to,
        subject=f"{agency_name} needs a few answers to kick off {project_name}",
        body=(
            f"{agency_name} started “{kickoff_title}” for {project_name}.\n\n"
            "A few quick questions will help set expectations before work gets underway — "
            "sign in to your client portal to answer them."
        ),
        html=render_html(
            heading=f"A few answers to kick off {project_name}",
            paragraphs=[
                f"{agency_name} started “{kickoff_title}” for {project_name}.",
                "A few quick questions will help set expectations before work gets underway — "
                "sign in to your client portal to answer them.",
            ],
        ),
    )


async def send_kickoff_reminder_email(*, to: str, agency_name: str, project_name: str, kickoff_title: str) -> None:
    await send_email(
        to=to,
        subject=f"Reminder: {agency_name} is still waiting on the {project_name} kickoff",
        body=(
            f"Just a friendly reminder — “{kickoff_title}” for {project_name} is still waiting on your answers.\n\n"
            "Sign in to your client portal to finish it up."
        ),
        html=render_html(
            heading=f"Still waiting on the {project_name} kickoff",
            paragraphs=[
                f"Just a friendly reminder — “{kickoff_title}” for {project_name} is still waiting on your answers.",
                "Sign in to your client portal to finish it up.",
            ],
        ),
    )


def join_names(names: list[str]) -> str:
    """ "A", "A and B", "A, B and C"."""
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


async def _send_access_email(*, to: str, subject: str, heading: str, paragraphs: list[str]) -> None:
    link = f"{settings.frontend_url}/portal/access"
    await send_email(
        to=to,
        subject=subject,
        body="\n\n".join([*paragraphs, f"Open the list in your client portal: {link}"]),
        html=render_html(heading=heading, paragraphs=paragraphs, cta_label="Open the list", cta_url=link),
    )


_NO_PASSWORDS = "You never need to send anyone a password: the steps let you add the team under their own login."


async def send_access_requested_email(*, to: str, agency_name: str, accounts: list[str]) -> None:
    await _send_access_email(
        to=to,
        subject=f"{agency_name} needs access to {len(accounts)} of your accounts"
        if len(accounts) > 1
        else f"{agency_name} needs access to one of your accounts",
        heading=f"{agency_name} needs access to your accounts",
        paragraphs=[
            f"To get to work, {agency_name} needs access to {join_names(accounts)}.",
            "Your client portal has short steps for each one.",
            _NO_PASSWORDS,
        ],
    )


async def send_access_sent_back_email(*, to: str, agency_name: str, account: str, note: str) -> None:
    await _send_access_email(
        to=to,
        subject=f"{agency_name} can't get into one of your accounts yet",
        heading="One more try",
        paragraphs=[f"{agency_name} couldn't get into {account}. They wrote:", f"“{note}”", _NO_PASSWORDS],
    )


async def send_access_reminder_email(*, to: str, agency_name: str, to_share: list[str], to_remove: list[str]) -> None:
    paragraphs = []
    if to_share:
        paragraphs.append(f"{agency_name} still needs access to {join_names(to_share)}.")
    if to_remove:
        paragraphs.append(f"{agency_name} asked you to remove their access to {join_names(to_remove)}.")
    await _send_access_email(
        to=to,
        subject=f"Reminder from {agency_name} about access to your accounts",
        heading="A reminder about your accounts",
        paragraphs=[*paragraphs, "Your client portal has short steps for each one."],
    )


async def send_access_removal_email(*, to: str, agency_name: str, accounts: list[str]) -> None:
    await _send_access_email(
        to=to,
        subject=f"You can remove {agency_name}'s access to your accounts",
        heading="Time to take back access",
        paragraphs=[
            f"{agency_name} no longer needs access to {join_names(accounts)}, and has asked you to remove it.",
            "Your client portal has short steps for each one. Tick them off as you go, so you both have a record.",
        ],
    )


def _clip(text: str, limit: int) -> str:
    text = text.strip()
    return text if len(text) <= limit else f"{text[: limit - 1].rstrip()}…"


async def send_feedback_received_email(
    *, to: str, title: str, message: str, surface: str, page_path: str | None, feedback_id: str
) -> None:
    """New product feedback, to the Binx team's inbox (``FEEDBACK_INBOX_EMAIL``)."""
    link = f"{settings.frontend_url}/admin/feedback/{feedback_id}"
    where = f"From the {'client portal' if surface == 'portal' else 'agency app'}" + (
        f", on {page_path}" if page_path else ""
    )
    quoted = _clip(message, 2000) if message else "(No comment — just a rating.)"
    await send_email(
        to=to,
        subject=title,
        body=f"{title}\n{where}\n\n{quoted}\n\nTriage it: {link}",
        html=render_html(
            heading=title,
            paragraphs=[where, quoted],
            cta_label="Open in the feedback inbox",
            cta_url=link,
        ),
    )


async def send_feedback_reply_email(*, to: str, label: str, original: str, response: str, path: str) -> None:
    """The Binx team's written reply, to someone who said it's fine to
    follow up. One recipient, like every other send here."""
    link = f"{settings.frontend_url}{path}"
    quoted = _clip(original, 600)
    await send_email(
        to=to,
        subject=f"We replied to your {label}",
        body=f"{response}\n\nYou wrote:\n{quoted}\n\nSee all your feedback: {link}",
        html=render_html(
            heading=f"We replied to your {label}",
            paragraphs=[response, f"You wrote: “{quoted}”"] if quoted else [response],
            cta_label="See your feedback",
            cta_url=link,
        ),
    )


async def send_proposal_signed_email(
    *,
    to: str,
    agency_name: str,
    title: str,
    signer_names: str,
    pdf: bytes,
    pdf_name: str,
    view_url: str,
) -> None:
    """The fully signed record, sent to each party once every signature is
    in, with the signed PDF attached. One recipient per message, like every
    email here, so nobody sees another party's address."""
    await send_email(
        to=to,
        subject=f"Signed: {title}",
        body=(
            f"“{title}” from {agency_name} has been signed by {signer_names}.\n\n"
            "The signed record is attached as a PDF: the proposal exactly as it was sent, "
            "each signature, and the audit trail. Keep it for your records.\n\n"
            f"View it online: {view_url}"
        ),
        html=render_html(
            heading=f"Signed: {title}",
            paragraphs=[
                f"“{title}” from {agency_name} has been signed by {signer_names}.",
                "The signed record is attached as a PDF: the proposal exactly as it was sent, "
                "each signature, and the audit trail. Keep it for your records.",
            ],
            cta_label="View the signing certificate",
            cta_url=view_url,
        ),
        attachments=[EmailAttachment(file_name=pdf_name, content=pdf, mime_type="application/pdf")],
    )


async def send_proposal_code_email(*, to: str, agency_name: str, title: str, code: str, minutes: int) -> None:
    """The code that opens a proposal its agency protected with one. Only
    ever sent to the proposal's own recipient address."""
    await send_email(
        to=to,
        subject=f"Your code for “{title}”: {code}",
        body=(
            f"Use this code to open “{title}” from {agency_name}:\n\n{code}\n\n"
            f"It works once, for the next {minutes} minutes. If you didn't ask for it, you can ignore this email."
        ),
        html=render_html(
            heading=code,
            paragraphs=[
                f"Use this code to open “{title}” from {agency_name}.",
                f"It works once, for the next {minutes} minutes. If you didn't ask for it, you can ignore this email.",
            ],
        ),
    )


async def send_proposal_accepted_email(
    *, to: str, agency_name: str, title: str, accept_url: str, deposit_text: str | None
) -> None:
    """Sent to a proposal's signer once it's complete and they've been set up
    as a client: their invitation into the agency's client portal, and the
    deposit waiting there, if any. The link carries a one-time invitation
    token, same as a normal portal invite."""
    next_step = (
        f"Your deposit invoice for {deposit_text} is waiting in the portal; work starts once it's paid."
        if deposit_text
        else "Your project, files and messages with the team will all be there."
    )
    await send_email(
        to=to,
        subject=f"Welcome aboard, {agency_name}'s client portal is ready",
        body=(
            f"Thanks for signing “{title}”. {agency_name} has set you up with a client portal.\n\n"
            f"{next_step}\n\n"
            f"Open your portal: {accept_url}\n\n"
            "This link is just for you and expires in 7 days."
        ),
        html=render_html(
            heading="Welcome aboard",
            paragraphs=[
                f"Thanks for signing “{title}”. {agency_name} has set you up with a client portal.",
                next_step,
                "This link is just for you and expires in 7 days.",
            ],
            cta_label="Open your portal",
            cta_url=accept_url,
        ),
    )


async def send_lead_portal_reply_email(
    *, to: str, agency_name: str, replier_name: str, body: str, portal_url: str
) -> None:
    """A reply from the agency to a question asked in a lead portal, with a
    link back to the conversation."""
    await send_email(
        to=to,
        subject=f"{replier_name} from {agency_name} replied",
        body=(
            f"{replier_name} from {agency_name} replied to your question:\n\n{body}\n\n"
            f"Reply or review your proposal: {portal_url}"
        ),
        html=render_html(
            heading=f"{replier_name} replied",
            paragraphs=[f"{replier_name} from {agency_name} replied to your question:", body],
            cta_label="Open the conversation",
            cta_url=portal_url,
        ),
    )
