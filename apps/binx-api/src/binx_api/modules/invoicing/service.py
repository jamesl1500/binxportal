"""Service layer for client invoicing.

Money is integer cents throughout; the subtotal / discount / tax / total on an
invoice are denormalized and recomputed here (``_recalculate``) on every edit
so the list view and reports never have to. A draft is freely editable; once
issued an invoice is frozen except for recording payments and voiding.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import TYPE_CHECKING, Literal
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import stripe
from fastapi import HTTPException, status
from sqlalchemy import and_, delete, false, func, not_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core import stripe_client
from binx_api.core.config import get_settings
from binx_api.core.database import get_or_create
from binx_api.core.email import send_invoice_payment_failed_email
from binx_api.core.errors import UpstreamError
from binx_api.modules.activity import service as activity_service
from binx_api.modules.activity.models import CATEGORY_INVOICING as ACTIVITY_CATEGORY_INVOICING
from binx_api.modules.activity.models import CATEGORY_SETTINGS as ACTIVITY_CATEGORY_SETTINGS
from binx_api.modules.activity.models import VISIBILITY_ADMIN
from binx_api.modules.agencies import service as agencies_service
from binx_api.modules.agencies.models import Agency, AgencyClient, AgencyMember
from binx_api.modules.billing import service as billing_service
from binx_api.modules.invoicing import fees
from binx_api.modules.invoicing.models import (
    STATUS_DRAFT,
    STATUS_PAID,
    STATUS_SENT,
    STATUS_VOID,
    AgencyBillingSettings,
    Invoice,
    InvoiceLineItem,
    InvoicePayment,
)
from binx_api.modules.invoicing.schemas import CheckoutOutcome, LineItemInput
from binx_api.modules.notifications import service as notifications_service
from binx_api.modules.notifications.models import (
    CATEGORY_INVOICING,
    EVENT_INVOICE_ISSUED,
    EVENT_INVOICE_PAID,
    EVENT_INVOICE_PAYMENT_FAILED,
)
from binx_api.modules.projects.models import Project
from binx_api.modules.services import service as services_service
from binx_api.modules.users.models import User

if TYPE_CHECKING:
    from stripe.params.checkout import SessionCreateParams as CheckoutSessionCreateParams
    from stripe.params.v2.core import AccountCreateParams

settings = get_settings()
logger = logging.getLogger(__name__)


def _format_money(amount_cents: int, currency: str) -> str:
    return f"{currency} {amount_cents / 100:,.2f}"


# ---- Plan limits --------------------------------------------------------
# Binx has no billing/plans yet — every agency can issue as many invoices as
# it likes. Same shape as projects/service.py's _check_can_create_project:
# once a plan carries an invoice cap, count here and raise
# HTTPException(status.HTTP_402_PAYMENT_REQUIRED, "...") before creating.
async def _check_can_create_invoice(db: AsyncSession, agency: Agency) -> None:
    return None


# ---- Money helpers -----------------------------------------------------


def _round_cents(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _line_amount(quantity: Decimal, unit_price_cents: int) -> int:
    return _round_cents(Decimal(quantity) * Decimal(unit_price_cents))


def _recalculate(invoice: Invoice, line_items: list[InvoiceLineItem]) -> None:
    """Recompute the denormalized totals from the current lines + discount +
    tax. The only place these four columns are ever written."""
    subtotal = sum(item.amount_cents for item in line_items)

    if invoice.discount_amount_cents is not None:
        discount = min(invoice.discount_amount_cents, subtotal)
    elif invoice.discount_percent is not None:
        discount = _round_cents(Decimal(subtotal) * Decimal(invoice.discount_percent) / Decimal(100))
    else:
        discount = 0

    taxable = subtotal - discount
    tax = _round_cents(Decimal(taxable) * Decimal(invoice.tax_rate_percent) / Decimal(100))

    invoice.subtotal_cents = subtotal
    invoice.discount_cents = discount
    invoice.tax_cents = tax
    invoice.total_cents = taxable + tax


def _display_status(invoice: Invoice, today: date | None = None) -> str:
    """The label the UI shows — the stored status, refined with the derived
    ``overdue`` / ``partial`` states."""
    today = today or datetime.now(UTC).date()
    if invoice.status in (STATUS_VOID, STATUS_PAID, STATUS_DRAFT):
        return invoice.status
    # sent:
    due = invoice.total_cents - invoice.amount_paid_cents
    if due > 0 and invoice.due_date < today:
        return "overdue"
    if 0 < invoice.amount_paid_cents < invoice.total_cents:
        return "partial"
    return STATUS_SENT


# Public name for other modules (exports) that show the same label.
display_status = _display_status


# ---- Billing settings ------------------------------------------------


async def platform_fee_bps(db: AsyncSession, agency_id: uuid.UUID) -> int:
    """Binx's rate on this agency's online payments right now."""
    subscription = await billing_service.get_or_create_subscription(db, agency_id)
    return fees.platform_fee_bps(billing_service.effective_plan_key(subscription))


async def get_or_create_billing_settings(db: AsyncSession, agency: Agency) -> AgencyBillingSettings:
    return await get_or_create(db, AgencyBillingSettings, agency_id=agency.id)


async def update_billing_settings(
    db: AsyncSession, agency: Agency, *, data: dict, actor: User | None = None
) -> AgencyBillingSettings:
    settings = await get_or_create_billing_settings(db, agency)
    for field, value in data.items():
        setattr(settings, field, value)
    await db.commit()
    await db.refresh(settings)

    await activity_service.log_agency_activity(
        db,
        agency.id,
        category=ACTIVITY_CATEGORY_SETTINGS,
        event_type="billing_settings_updated",
        visibility=VISIBILITY_ADMIN,
        summary=f"{actor.full_name} updated the billing settings" if actor else "Billing settings updated",
        actor=actor,
    )
    return settings


# ---- Stripe Connect (client-invoice payments) -------------------------
# Money settles directly into the agency's own Stripe account ("direct
# charge" pattern) rather than pooling in Binx's — see
# client_portal/router.py::pay_invoice and invoicing/webhooks_router.py.

# Which page Stripe's onboarding should come back to. A fixed list, so the
# return URL can never be pointed somewhere else.
ConnectReturnTo = Literal["settings", "onboarding", "new_agency"]

# Stripe doesn't publish a limit for this field. The full name is in metadata.
CONNECT_DISPLAY_NAME_MAX = 100


def _connect_return_url(agency_id: uuid.UUID, state: str, return_to: ConnectReturnTo) -> str:
    """Where Stripe sends the browser back to. It names the agency because
    the web app's "current agency" is a cookie: someone who switched agencies
    while on Stripe would otherwise land on a different agency's settings."""
    query = urlencode({"agency": str(agency_id), "stripe": state, "to": return_to})
    return f"{settings.frontend_url}/api/stripe/connect/return?{query}"


# What an agency sees when Stripe won't set up its account. A refusal here
# is nearly always on the platform's side (e.g. Binx's own Stripe account not
# yet activated for live payments, or Connect not enabled on it), never
# something the agency can fix, so the message doesn't ask them to change
# anything; the error is reported with its Stripe request id.
CONNECT_UNAVAILABLE = (
    "We couldn't connect Stripe just now. It's a problem on our side, not with your account; "
    "we've been notified. Please try again later."
)


def _connect_failed(exc: stripe.StripeError) -> UpstreamError:
    return UpstreamError(CONNECT_UNAVAILABLE, service="stripe", code="stripe_connect_unavailable")


async def _create_connect_account(
    db: AsyncSession, agency: Agency, billing_settings: AgencyBillingSettings, *, created_by: User, country: str
) -> AgencyBillingSettings:
    """Creates this agency's Stripe account, unless a concurrent request just
    did. The row lock is held across the Stripe call so a double click can't
    create two accounts and orphan one of them."""
    locked = await db.execute(
        select(AgencyBillingSettings)
        .where(AgencyBillingSettings.id == billing_settings.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    billing_settings = locked.scalar_one()
    if billing_settings.stripe_connect_account_id is not None:
        await db.commit()  # releases the lock
        return billing_settings

    account_params: AccountCreateParams = {
        "dashboard": "full",
        "display_name": agency.name[:CONNECT_DISPLAY_NAME_MAX],
        "identity": {"country": country},
        "configuration": {
            "merchant": {
                "capabilities": {
                    "card_payments": {"requested": True},
                },
            },
        },
        "defaults": {
            "responsibilities": {
                "fees_collector": "stripe",
                "losses_collector": "stripe",
            },
        },
        # Ties the account to its agency and creator from the Stripe side too,
        # so it stays traceable even if the agency is later deleted here.
        "metadata": {
            "binx_agency_id": str(agency.id),
            "binx_agency_name": agency.name,
            "binx_created_by_user_id": str(created_by.id),
        },
    }
    # Prefilled so Stripe's hosted form asks for one thing less.
    account_params["contact_email"] = billing_settings.contact_email or created_by.email
    try:
        account = await stripe_client.create_connect_account(account_params)
    except stripe.StripeError as exc:
        await db.rollback()  # releases the lock
        raise _connect_failed(exc) from exc
    except Exception:
        await db.rollback()  # releases the lock
        raise

    billing_settings.stripe_connect_account_id = account.id
    billing_settings.stripe_connect_created_by_user_id = created_by.id
    billing_settings.stripe_connect_created_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(billing_settings)

    await activity_service.log_agency_activity(
        db,
        agency.id,
        category=ACTIVITY_CATEGORY_SETTINGS,
        event_type="stripe_connect_account_created",
        visibility=VISIBILITY_ADMIN,
        summary=f"{created_by.full_name} started a Stripe account for {agency.name}",
        actor=created_by,
    )
    return billing_settings


async def start_connect_onboarding(
    db: AsyncSession,
    agency: Agency,
    *,
    created_by: User,
    return_to: ConnectReturnTo = "settings",
    country: str = "US",
) -> str:
    """Get-or-create this agency's own v2 Core Account (Merchant configuration
    — direct charges, the agency is merchant of record for its own client
    invoices, same "direct charge" pattern noted above), then always mint a
    fresh Account Link — they expire in minutes, so a stored URL is never
    reusable and "Continue onboarding" must call this again.

    ``created_by`` is recorded only when this call creates the account; a
    teammate continuing someone else's onboarding doesn't become its creator.

    ``dashboard: "full"`` + ``fees_collector``/``losses_collector: "stripe"``
    is Stripe's own recommended SaaS/direct-charge configuration (see
    docs.stripe.com/connect/saas/tasks/create) — matches what this flow
    already behaviorally assumed under the old v1 Express account (Stripe
    absorbing negative-balance liability), so no liability shift here."""
    if not settings.stripe_secret_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Stripe isn't configured")
    billing_settings = await get_or_create_billing_settings(db, agency)
    if billing_settings.stripe_connect_account_id is None:
        billing_settings = await _create_connect_account(
            db, agency, billing_settings, created_by=created_by, country=country
        )

    account_id = billing_settings.stripe_connect_account_id
    if account_id is None:  # set just above; narrows the type
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Couldn't create a Stripe account")
    try:
        link = await _create_onboarding_link(agency.id, account_id, return_to)
    except stripe.StripeError as exc:
        raise _connect_failed(exc) from exc
    return stripe_client.require_url(link.url)


async def _create_onboarding_link(agency_id: uuid.UUID, account_id: str, return_to: ConnectReturnTo):
    return await stripe_client.create_account_link(
        {
            "account": account_id,
            # No `configurations` here: Stripe removed that field from
            # Account Links (API 2026-09-30.endive, which the SDK pins). The
            # link onboards whatever the account was created with — merchant.
            "use_case": {
                "type": "account_onboarding",
                "account_onboarding": {
                    "refresh_url": _connect_return_url(agency_id, "refresh", return_to),
                    "return_url": _connect_return_url(agency_id, "return", return_to),
                },
            },
        }
    )


async def connect_created_by_name(db: AsyncSession, billing_settings: AgencyBillingSettings) -> str | None:
    """Who started this agency's Stripe account, for the settings panel."""
    if billing_settings.stripe_connect_created_by_user_id is None:
        return None
    result = await db.execute(
        select(User.full_name).where(User.id == billing_settings.stripe_connect_created_by_user_id)
    )
    return result.scalar_one_or_none()


async def sync_connect_status(db: AsyncSession, account: stripe.v2.core.Account) -> AgencyBillingSettings | None:
    """Stores what ``account`` (retrieved with its merchant configuration,
    see ``refresh_connect_account``) says about taking payments. Returns ``None`` if the account id
    isn't recognised (shouldn't happen outside a misconfigured webhook, but a
    webhook handler must never 500 on an unexpected payload).

    v2's Merchant configuration has no v1-style flat
    charges_enabled/details_submitted/payouts_enabled booleans — capability
    *status* is the go-live signal instead (see
    docs.stripe.com/connect/accounts-v2 and this repo's
    .agents/skills/stripe-best-practices/references/connect.md). ``merchant``
    is ``None`` until the configuration has actually been applied, which
    reads the same as "not submitted" for our purposes."""
    result = await db.execute(
        select(AgencyBillingSettings).where(AgencyBillingSettings.stripe_connect_account_id == account.id)
    )
    billing_settings = result.scalar_one_or_none()
    if billing_settings is None:
        return None

    merchant = account.configuration.merchant if account.configuration else None
    # Every level here is optional in the v2 Account: a capability that hasn't
    # been requested (or a merchant config still being applied) is simply
    # absent. A webhook must never 500 on that, so read each one defensively.
    capabilities = merchant.capabilities if merchant else None
    card_payments = capabilities.card_payments if capabilities else None
    card_payments_active = bool(card_payments and card_payments.status == "active")
    stripe_balance = capabilities.stripe_balance if capabilities else None
    payouts = stripe_balance.payouts if stripe_balance else None
    payouts_active = bool(payouts and payouts.status == "active")

    billing_settings.stripe_connect_charges_enabled = card_payments_active
    billing_settings.stripe_connect_details_submitted = merchant is not None
    billing_settings.stripe_connect_payouts_enabled = payouts_active
    if billing_settings.stripe_connect_charges_enabled and billing_settings.stripe_connect_onboarded_at is None:
        billing_settings.stripe_connect_onboarded_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(billing_settings)
    return billing_settings


async def refresh_connect_account(db: AsyncSession, account_id: str) -> AgencyBillingSettings | None:
    """Reads the account from Stripe and stores its status. Stripe leaves
    ``configuration`` null unless asked for it, which would read as "can't
    take payments", so always fetch through here."""
    account = await stripe_client.retrieve_connect_account(account_id, {"include": ["configuration.merchant"]})
    return await sync_connect_status(db, account)


async def get_connect_status(db: AsyncSession, agency: Agency, *, refresh: bool = False) -> AgencyBillingSettings:
    """A plain local read, unless ``refresh`` is set and the row still looks
    pending — then one live lookup, so the page is right even if the account
    webhook is late or never arrives."""
    billing_settings = await get_or_create_billing_settings(db, agency)
    if refresh and billing_settings.stripe_connect_account_id and not billing_settings.stripe_connect_charges_enabled:
        try:
            updated = await refresh_connect_account(db, billing_settings.stripe_connect_account_id)
        except stripe.StripeError:
            # The person just came back from Stripe: show the page with what
            # we know. The account webhook will catch it up.
            logger.warning("Couldn't refresh Connect status for agency %s", agency.id, exc_info=True)
            return billing_settings
        if updated is not None:
            return updated
    return billing_settings


async def start_invoice_checkout(
    db: AsyncSession,
    invoice: Invoice,
    agency: Agency,
    billing_settings: AgencyBillingSettings,
    *,
    paid_by: User | None,
    success_url: str | None = None,
    cancel_url: str | None = None,
    extra_metadata: dict[str, str] | None = None,
) -> str:
    """A Checkout Session created *on the connected account* — the agency is
    the merchant of record. Always for the full outstanding balance; no
    partial-payment concept exists anywhere in this system. ``paid_by`` is
    threaded through as metadata so the webhook can attribute the resulting
    ``InvoicePayment`` to the contact who actually paid, the same way the
    (now-removed) synchronous stub did.

    Binx's platform fee (Free plan only) rides along as the PaymentIntent's
    ``application_fee_amount`` — it comes out of the agency's side, so the
    client pays exactly the invoice balance. See invoicing/fees.py.

    The return URLs default to the client portal's invoice page; a payer
    with no account yet (a proposal's signer paying its deposit, see
    proposals/deposit.py) passes ``paid_by=None`` and its own pages.

    Refused while an earlier payment is still processing, and closes any
    payment page opened earlier, so nobody pays the same invoice twice."""
    await hold_online_payment(db, invoice)
    if invoice.status != STATUS_SENT:
        raise HTTPException(status.HTTP_409_CONFLICT, "This invoice isn't awaiting payment")
    balance = invoice.total_cents - invoice.amount_paid_cents
    fee_cents = fees.platform_fee_cents(balance, await platform_fee_bps(db, agency.id))

    params: CheckoutSessionCreateParams = {
        "mode": "payment",
        "line_items": [
            {
                "quantity": 1,
                "price_data": {
                    "currency": invoice.currency.lower(),
                    "unit_amount": balance,
                    "product_data": {"name": f"Invoice {invoice.number}"},
                },
            }
        ],
        "metadata": {
            **(extra_metadata or {}),
            "invoice_id": str(invoice.id),
            "agency_id": str(agency.id),
            **({"paid_by_user_id": str(paid_by.id)} if paid_by else {}),
            # The fee as charged, so a recorded payment can fall back to it
            # if the charge's balance transaction can't be read.
            "platform_fee_cents": str(fee_cents),
        },
        # {CHECKOUT_SESSION_ID} is a Stripe template variable, filled in on
        # redirect — the return page hands it to confirm_checkout_session so
        # the payment is recorded without waiting on the webhook.
        "success_url": success_url
        or f"{settings.frontend_url}/portal/invoices/{invoice.id}?checkout=success&session_id={{CHECKOUT_SESSION_ID}}",
        "cancel_url": cancel_url or f"{settings.frontend_url}/portal/invoices/{invoice.id}?checkout=cancel",
    }
    if fee_cents:
        params["payment_intent_data"] = {"application_fee_amount": fee_cents}

    session = await stripe_client.create_checkout_session(
        params, stripe_account=billing_settings.stripe_connect_account_id
    )
    url = stripe_client.require_url(session.url)
    invoice.pending_checkout_session_id = session.id
    await db.commit()
    await db.refresh(invoice)
    return url


# Checkout Session payment_status values that mean the money is actually in.
# "unpaid" on a completed session means an async method (e.g. a bank debit)
# is still settling — Stripe follows up with
# checkout.session.async_payment_succeeded (or _failed) later.
_SETTLED_PAYMENT_STATUSES = ("paid", "no_payment_required")


def _metadata_int(metadata: dict, key: str) -> int | None:
    value = metadata.get(key)
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


async def _charged_fees(
    db: AsyncSession, agency_id: uuid.UUID, payment_intent_id: str
) -> tuple[int | None, int | None]:
    """``(stripe_fee_cents, platform_fee_cents)`` as Stripe actually charged
    them, read from the charge's balance transaction on the agency's
    connected account. For a direct charge, that balance transaction's
    ``fee_details`` splits Stripe's processing fee (``stripe_fee``) from the
    platform's ``application_fee``.

    Best effort: either value is ``None`` when it can't be read (Stripe
    isn't configured, the call fails, or an async payment method hasn't
    produced a balance transaction yet). Recording the payment must never
    fail on this."""
    if not settings.stripe_secret_key:
        return None, None
    account_id = (
        await db.execute(
            select(AgencyBillingSettings.stripe_connect_account_id).where(AgencyBillingSettings.agency_id == agency_id)
        )
    ).scalar_one_or_none()
    if account_id is None:
        return None, None
    try:
        intent = await stripe_client.retrieve_payment_intent(
            payment_intent_id, {"expand": ["latest_charge.balance_transaction"]}, stripe_account=account_id
        )
    except stripe.StripeError:
        logger.warning("Couldn't read the fees for payment intent %s", payment_intent_id, exc_info=True)
        return None, None

    # Both levels are expandable: a bare id string means the expand didn't
    # reach it, which reads the same as "not available yet".
    charge = intent.latest_charge
    balance_transaction = None if isinstance(charge, str) else getattr(charge, "balance_transaction", None)
    fee_details = None if isinstance(balance_transaction, str) else getattr(balance_transaction, "fee_details", None)
    if not fee_details:
        return None, None
    stripe_fee = sum(detail.amount for detail in fee_details if detail.type == "stripe_fee")
    application_fees = [detail.amount for detail in fee_details if detail.type == "application_fee"]
    return stripe_fee, (sum(application_fees) if application_fees else None)


async def record_checkout_payment(db: AsyncSession, session: stripe.checkout.Session) -> Invoice | None:
    """Records a settled client-invoice Checkout Session as an
    ``InvoicePayment`` — the single idempotent path shared by the Connect
    webhook (``checkout.session.completed`` / ``async_payment_succeeded``,
    whichever endpoint it arrives on) and the portal's return-page
    confirmation (``confirm_checkout_session``). Whichever of those gets
    there first records it; the other finds it already there.

    Returns the invoice when the session is an invoice payment that is (now)
    recorded, ``None`` when it isn't one or hasn't settled yet."""
    if session.mode != "payment" or session.payment_status not in _SETTLED_PAYMENT_STATUSES:
        return None

    # StripeObject isn't a real dict (no .get()) — .to_dict() gives us one.
    metadata = session.metadata.to_dict() if session.metadata else {}
    invoice_id = metadata.get("invoice_id")
    agency_id = metadata.get("agency_id")
    if invoice_id is None or agency_id is None:
        return None

    # The PaymentIntent id is what makes recording idempotent (it's the
    # unique key the webhook and the return page race on). A settled card
    # payment always has one and an amount; without either we can't record
    # safely, so leave it for the agency to record by hand rather than risk a
    # duplicate (NULL never matches the dedupe lookup below).
    payment_intent_id = stripe_client.expandable_id(session.payment_intent)
    if payment_intent_id is None or session.amount_total is None:
        logger.warning(
            "Checkout session %s settled without a payment intent/amount; not auto-recording invoice %s",
            session.id,
            invoice_id,
        )
        return None

    # Not here: deleted since, or a session from another environment that
    # shares this Stripe account (test mode's webhook goes to staging, local
    # E2E runs pay through it too). Nothing to record, and a 404 would only
    # make Stripe retry for days and eventually disable the endpoint.
    invoice = await db.get(Invoice, uuid.UUID(invoice_id))
    if invoice is None or str(invoice.agency_id) != agency_id:
        logger.warning("Checkout session %s is for unknown invoice %s; not recorded", session.id, invoice_id)
        return None
    existing = await db.execute(
        select(InvoicePayment.id).where(InvoicePayment.stripe_payment_intent_id == payment_intent_id)
    )
    _clear_pending_payment(invoice, session.id)
    if existing.scalar_one_or_none() is not None:
        await db.commit()
        return invoice  # already recorded — a redelivery, or the other path got here first

    paid_by_user_id = metadata.get("paid_by_user_id")
    recorded_by = await db.get(User, uuid.UUID(paid_by_user_id)) if paid_by_user_id else None

    stripe_fee, platform_fee = await _charged_fees(db, invoice.agency_id, payment_intent_id)
    if platform_fee is None:
        # What the session was created with; a session from before the
        # platform fee carries none, and the fee was zero then.
        platform_fee = _metadata_int(metadata, "platform_fee_cents") or 0
    try:
        await add_payment(
            db,
            invoice,
            recorded_by=recorded_by,
            amount_cents=session.amount_total,
            paid_on=datetime.now(UTC).date(),
            method="stripe",
            reference=None,
            stripe_payment_intent_id=payment_intent_id,
            stripe_checkout_session_id=session.id,
            platform_fee_cents=platform_fee,
            stripe_fee_cents=stripe_fee,
        )
    except IntegrityError:
        # Lost a race with the other path on the unique PaymentIntent id —
        # it's recorded either way.
        await db.rollback()
        return await get_invoice_or_404(db, uuid.UUID(agency_id), uuid.UUID(invoice_id))
    return invoice


PAYMENT_PROCESSING = (
    "A payment for this invoice is already processing. Bank payments can take a few business days to clear."
)


def _clear_pending_payment(invoice: Invoice, session_id: str) -> None:
    """Only for the session it was set by: an older one finishing says
    nothing about a newer payment."""
    if invoice.pending_checkout_session_id == session_id:
        invoice.pending_checkout_session_id = None
        invoice.payment_processing_since = None


async def _is_still_processing(session: stripe.checkout.Session, stripe_account: str | None) -> bool:
    """Whether a completed-but-unpaid session may still settle. The session
    says "unpaid" both before the bank answers and after it refuses; the
    PaymentIntent tells them apart. When it can't be read, assume it may:
    blocking a second payment is the safer mistake, and it's checked again
    the next time the invoice is opened."""
    payment_intent_id = stripe_client.expandable_id(session.payment_intent)
    if payment_intent_id is None or stripe_account is None or not settings.stripe_secret_key:
        return True
    try:
        intent = await stripe_client.retrieve_payment_intent(payment_intent_id, stripe_account=stripe_account)
    except stripe.StripeError:
        logger.warning("Couldn't check payment intent %s", payment_intent_id, exc_info=True)
        return True
    # Not just "processing": a bank account verified by micro-deposits waits
    # in "requires_action". These two are where a refused payment ends up.
    return intent.status not in ("requires_payment_method", "canceled")


async def _connected_account_id(db: AsyncSession, agency_id: uuid.UUID) -> str | None:
    return await db.scalar(
        select(AgencyBillingSettings.stripe_connect_account_id).where(AgencyBillingSettings.agency_id == agency_id)
    )


async def mark_payment_processing(db: AsyncSession, session: stripe.checkout.Session) -> bool:
    """A client finished checkout with a method that clears later. Remembers
    it on the invoice until the settled or failed event. Returns whether the
    payment may still settle (False: the bank has already refused it)."""
    metadata = session.metadata.to_dict() if session.metadata else {}
    invoice_id = metadata.get("invoice_id")
    agency_id = metadata.get("agency_id")
    if session.mode != "payment" or invoice_id is None or agency_id is None:
        return False
    # Stripe doesn't promise event order, so this can arrive after the
    # payment settled or failed: ask, rather than trust the event.
    processing = await _is_still_processing(session, await _connected_account_id(db, uuid.UUID(agency_id)))
    invoice = await db.get(Invoice, uuid.UUID(invoice_id))
    if not processing or invoice is None or str(invoice.agency_id) != agency_id or invoice.status != STATUS_SENT:
        return processing
    if invoice.pending_checkout_session_id != session.id or invoice.payment_processing_since is None:
        invoice.pending_checkout_session_id = session.id
        invoice.payment_processing_since = datetime.now(UTC)
    await db.commit()
    await db.refresh(invoice)
    return True


def _is_out_of_reach(exc: stripe.StripeError) -> bool:
    """The agency disconnected or replaced its Stripe account, so this
    checkout can never be looked up again. Unlike an outage, retrying won't
    help: carry on rather than lock the invoice for good."""
    return isinstance(exc, stripe.PermissionError) or exc.code == "resource_missing"


async def resolve_pending_payment(db: AsyncSession, invoice: Invoice) -> None:
    """Re-checks a processing payment with Stripe, so a webhook that never
    arrived can't leave an invoice unpayable. No-op when nothing is pending;
    when Stripe can't be reached, the invoice is left as it was."""
    session_id = invoice.pending_checkout_session_id
    if session_id is None or invoice.payment_processing_since is None or not settings.stripe_secret_key:
        return
    account_id = await _connected_account_id(db, invoice.agency_id)
    if account_id is None:
        return
    try:
        session = await stripe_client.retrieve_checkout_session(session_id, stripe_account=account_id)
    except stripe.StripeError as exc:
        logger.warning("Couldn't check the pending payment on invoice %s", invoice.id, exc_info=True)
        if _is_out_of_reach(exc):
            _clear_pending_payment(invoice, session_id)
            await db.commit()
            await db.refresh(invoice)
        return
    if session.payment_status in _SETTLED_PAYMENT_STATUSES:
        if invoice.status != STATUS_VOID:
            await record_checkout_payment(db, session)
    elif not await _is_still_processing(session, account_id):
        _clear_pending_payment(invoice, session_id)
        await db.commit()
    await db.refresh(invoice)


async def _close_open_checkout(db: AsyncSession, invoice: Invoice) -> None:
    """Expires the invoice's open payment page. If it turns out the client
    finished it first, records that instead."""
    session_id = invoice.pending_checkout_session_id
    account_id = await _connected_account_id(db, invoice.agency_id)
    if session_id is None or account_id is None or not settings.stripe_secret_key:
        return
    try:
        try:
            await stripe_client.expire_checkout_session(session_id, stripe_account=account_id)
        except stripe.InvalidRequestError:  # no longer open: completed, or expired by itself
            session = await stripe_client.retrieve_checkout_session(session_id, stripe_account=account_id)
            if session.status == "open":
                raise
            if session.status == "complete":
                if session.payment_status in _SETTLED_PAYMENT_STATUSES:
                    await record_checkout_payment(db, session)
                    await db.refresh(invoice)
                    return
                if await mark_payment_processing(db, session):
                    await db.refresh(invoice)
                    return
    except stripe.StripeError as exc:
        logger.warning("Couldn't close checkout %s on invoice %s", session_id, invoice.id, exc_info=True)
        if not _is_out_of_reach(exc):
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "We couldn't check with Stripe for an online payment on this invoice. Try again in a moment.",
            ) from exc
    _clear_pending_payment(invoice, session_id)


async def hold_online_payment(db: AsyncSession, invoice: Invoice) -> None:
    """Call before anything that changes what the client owes (a new
    checkout, a payment recorded by hand, voiding). Makes sure no earlier
    checkout can still take money: closes an open payment page, and refuses
    (409) while a submitted payment is clearing.

    Leaves the invoice row locked until the caller commits, so two requests
    can't each start a checkout the other doesn't know about. ``invoice`` is
    re-read: check its status after this, not before."""
    await resolve_pending_payment(db, invoice)
    await db.refresh(invoice, with_for_update=True)
    if invoice.pending_checkout_session_id and invoice.payment_processing_since is None:
        await _close_open_checkout(db, invoice)
    if invoice.payment_processing_since:
        raise HTTPException(status.HTTP_409_CONFLICT, PAYMENT_PROCESSING)


async def _hold_for_staff(db: AsyncSession, invoice: Invoice) -> None:
    """``hold_online_payment``, stopping if it found a payment the staff
    member hadn't seen when they decided to act."""
    paid_before = invoice.amount_paid_cents
    await hold_online_payment(db, invoice)
    if invoice.amount_paid_cents > paid_before:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "A payment on this invoice has just come in. Check the updated balance before you continue.",
        )


def _pay_again_url(session: stripe.checkout.Session) -> str | None:
    """The page this checkout was started from (the portal invoice, or the
    proposal for a deposit): its cancel URL, minus the part that would make
    that page say the payment was cancelled."""
    if not session.cancel_url:
        return None
    parts = urlsplit(session.cancel_url)
    query = [(key, value) for key, value in parse_qsl(parts.query) if key not in ("checkout", "deposit")]
    return urlunsplit(parts._replace(query=urlencode(query)))


async def handle_failed_checkout_payment(db: AsyncSession, session: stripe.checkout.Session) -> None:
    """``checkout.session.async_payment_failed``: a bank debit or similar was
    submitted, the client was told it was processing, and days later the bank
    turned it down. Nothing was recorded, so the invoice is still open; this
    is what tells the agency and the client."""
    metadata = session.metadata.to_dict() if session.metadata else {}
    invoice_id = metadata.get("invoice_id")
    agency_id = metadata.get("agency_id")
    if session.mode != "payment" or invoice_id is None or agency_id is None:
        return
    invoice = await db.get(Invoice, uuid.UUID(invoice_id))
    if invoice is not None and str(invoice.agency_id) == agency_id:
        _clear_pending_payment(invoice, session.id)
        await db.commit()
        await db.refresh(invoice)
    # Deleted, voided or paid some other way since: nothing left to chase.
    if invoice is None or str(invoice.agency_id) != agency_id or invoice.status != STATUS_SENT:
        return
    agency = await db.get(Agency, invoice.agency_id)
    if agency is None:
        return

    paid_by_user_id = metadata.get("paid_by_user_id")
    payer = await db.get(User, uuid.UUID(paid_by_user_id)) if paid_by_user_id else None
    payer_name = payer.full_name if payer else "The client"
    payer_email = payer.email if payer else (session.customer_details.email if session.customer_details else None)
    balance = invoice.total_cents - invoice.amount_paid_cents
    money = _format_money(session.amount_total if session.amount_total is not None else balance, invoice.currency)

    await notifications_service.notify_many(
        db,
        user_ids={uid for uid in (invoice.created_by_id, invoice.issued_by_id) if uid is not None},
        category=CATEGORY_INVOICING,
        event_type=EVENT_INVOICE_PAYMENT_FAILED,
        title=f"Payment failed for invoice {invoice.number}",
        body=f"{payer_name}'s online payment of {money} didn't go through, so the invoice is still unpaid.",
        link=f"/invoices/{invoice.id}",
        agency_id=invoice.agency_id,
        actor=payer,
    )
    await activity_service.log_agency_activity(
        db,
        invoice.agency_id,
        category=ACTIVITY_CATEGORY_INVOICING,
        event_type="invoice_payment_failed",
        summary=f"{payer_name}'s {money} online payment on invoice {invoice.number} didn't go through",
        actor=payer,
        target_type="invoice",
        target_id=invoice.id,
        target_name=invoice.number,
    )
    if payer_email:
        await send_invoice_payment_failed_email(
            to=payer_email,
            agency_name=agency.name,
            invoice_number=invoice.number,
            amount=money,
            pay_url=_pay_again_url(session),
        )


_SESSION_NOT_FOUND = (
    "We couldn't find that payment with Stripe. If you were charged, please contact the agency so they can check."
)


async def confirm_checkout_session(
    db: AsyncSession, invoice: Invoice, agency: Agency, billing_settings: AgencyBillingSettings, session_id: str
) -> CheckoutOutcome:
    """The portal return page's direct check with Stripe, so a client sees a
    real answer without waiting on (or depending on) webhook delivery.
    Fetches the session from the agency's connected account, refuses one that
    belongs to a different invoice/agency, records the payment if it has
    settled (idempotently, via ``record_checkout_payment``), and returns the
    outcome — see ``CheckoutConfirmRead`` for what each means."""
    if not billing_settings.stripe_connect_account_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "Online payment isn't set up for this agency yet")
    try:
        session = await stripe_client.retrieve_checkout_session(
            session_id, stripe_account=billing_settings.stripe_connect_account_id
        )
    except stripe.InvalidRequestError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, _SESSION_NOT_FOUND) from exc

    metadata = session.metadata.to_dict() if session.metadata else {}
    if metadata.get("invoice_id") != str(invoice.id) or metadata.get("agency_id") != str(agency.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, _SESSION_NOT_FOUND)

    if session.status == "complete" and session.payment_status in _SETTLED_PAYMENT_STATUSES:
        await record_checkout_payment(db, session)
        return "paid"
    if session.status == "complete":
        return "processing" if await mark_payment_processing(db, session) else "failed"
    if session.status == "expired":
        return "failed"
    return "open"


async def _next_invoice_number(db: AsyncSession, agency: Agency) -> str:
    """Allocate the next per-agency invoice number under a row lock so two
    concurrent creations can't collide on it."""
    await get_or_create_billing_settings(db, agency)  # ensure the row exists to lock
    # populate_existing: the row is already in the session (loaded just
    # above, unlocked), and without it the locked SELECT hands back that
    # cached object with the counter read *before* the lock, so two
    # concurrent creations would still get the same number.
    result = await db.execute(
        select(AgencyBillingSettings)
        .where(AgencyBillingSettings.agency_id == agency.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    settings = result.scalar_one()
    number = f"{settings.invoice_prefix}{settings.next_invoice_number:0{settings.number_padding}d}"
    settings.next_invoice_number += 1
    return number


# ---- Guards ---------------------------------------------------------


async def _require_agency_member(db: AsyncSession, agency_id: uuid.UUID, user_id: uuid.UUID) -> None:
    result = await db.execute(
        select(AgencyMember.id).where(AgencyMember.agency_id == agency_id, AgencyMember.user_id == user_id)
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Only agency members can be assigned to an invoice")


async def get_invoice_or_404(db: AsyncSession, agency_id: uuid.UUID, invoice_id: uuid.UUID) -> Invoice:
    result = await db.execute(select(Invoice).where(Invoice.id == invoice_id, Invoice.agency_id == agency_id))
    invoice = result.scalar_one_or_none()
    if invoice is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invoice not found")
    return invoice


def _require_draft(invoice: Invoice) -> None:
    if invoice.status != STATUS_DRAFT:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Only draft invoices can be edited — void this one and start a new one"
        )


# ---- Line items ----------------------------------------------------


async def _list_line_items(db: AsyncSession, invoice_id: uuid.UUID) -> list[InvoiceLineItem]:
    result = await db.execute(
        select(InvoiceLineItem).where(InvoiceLineItem.invoice_id == invoice_id).order_by(InvoiceLineItem.position)
    )
    return list(result.scalars().all())


async def list_line_items(db: AsyncSession, invoice_id: uuid.UUID) -> list[InvoiceLineItem]:
    """Public wrapper — time_tracking/service.py needs the created rows (in
    the order they were submitted) to link each one back to its source
    TimeEntry after create_invoice() returns."""
    return await _list_line_items(db, invoice_id)


async def _replace_line_items(
    db: AsyncSession, invoice: Invoice, line_items: list[LineItemInput]
) -> list[InvoiceLineItem]:
    await services_service.validate_service_ids(db, invoice.agency_id, (item.service_id for item in line_items))
    await db.execute(
        delete(InvoiceLineItem)
        .where(InvoiceLineItem.invoice_id == invoice.id)
        .execution_options(synchronize_session=False)
    )
    rows: list[InvoiceLineItem] = []
    for position, item in enumerate(line_items):
        row = InvoiceLineItem(
            invoice_id=invoice.id,
            position=position,
            description=item.description,
            quantity=item.quantity,
            unit_price_cents=item.unit_price_cents,
            amount_cents=_line_amount(item.quantity, item.unit_price_cents),
            service_id=item.service_id,
        )
        db.add(row)
        rows.append(row)
    return rows


# ---- Create / read / update ---------------------------------------


async def create_invoice(
    db: AsyncSession,
    agency: Agency,
    *,
    created_by: User | None,
    client_id: uuid.UUID,
    project_id: uuid.UUID | None,
    issue_date: date | None,
    due_date: date | None,
    discount_amount_cents: int | None,
    discount_percent: Decimal | None,
    tax_rate_percent: Decimal,
    notes: str | None,
    payment_instructions: str | None,
    line_items: list[LineItemInput],
) -> Invoice:
    await _check_can_create_invoice(db, agency)
    await agencies_service.get_client_or_404(db, agency.id, client_id)
    if project_id is not None:
        result = await db.execute(select(Project.id).where(Project.id == project_id, Project.agency_id == agency.id))
        if result.scalar_one_or_none() is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")

    settings = await get_or_create_billing_settings(db, agency)
    issue = issue_date or datetime.now(UTC).date()
    due = due_date or issue + timedelta(days=settings.default_due_days)
    number = await _next_invoice_number(db, agency)

    invoice = Invoice(
        agency_id=agency.id,
        client_id=client_id,
        project_id=project_id,
        number=number,
        status=STATUS_DRAFT,
        currency=settings.currency,
        issue_date=issue,
        due_date=due,
        discount_amount_cents=discount_amount_cents,
        discount_percent=discount_percent,
        tax_rate_percent=tax_rate_percent,
        notes=notes if notes is not None else settings.default_notes,
        payment_instructions=(
            payment_instructions if payment_instructions is not None else settings.payment_instructions
        ),
        created_by_id=created_by.id if created_by else None,
    )
    db.add(invoice)
    await db.flush()

    rows = await _replace_line_items(db, invoice, line_items)
    _recalculate(invoice, rows)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Could not create invoice, please try again") from None

    await db.refresh(invoice)

    await activity_service.log_agency_activity(
        db,
        agency.id,
        category=ACTIVITY_CATEGORY_INVOICING,
        event_type="invoice_created",
        summary=(
            f"{created_by.full_name} drafted invoice {invoice.number}"
            if created_by
            else f"Invoice {invoice.number} was auto-drafted from a recurring schedule"
        ),
        actor=created_by,
        target_type="invoice",
        target_id=invoice.id,
        target_name=invoice.number,
    )
    return invoice


async def update_invoice(
    db: AsyncSession,
    invoice: Invoice,
    *,
    client_id: uuid.UUID,
    project_id: uuid.UUID | None,
    issue_date: date | None,
    due_date: date | None,
    discount_amount_cents: int | None,
    discount_percent: Decimal | None,
    tax_rate_percent: Decimal,
    notes: str | None,
    payment_instructions: str | None,
    line_items: list[LineItemInput],
) -> Invoice:
    _require_draft(invoice)
    await agencies_service.get_client_or_404(db, invoice.agency_id, client_id)
    if project_id is not None:
        result = await db.execute(
            select(Project.id).where(Project.id == project_id, Project.agency_id == invoice.agency_id)
        )
        if result.scalar_one_or_none() is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")

    invoice.client_id = client_id
    invoice.project_id = project_id
    if issue_date is not None:
        invoice.issue_date = issue_date
    if due_date is not None:
        invoice.due_date = due_date
    invoice.discount_amount_cents = discount_amount_cents
    invoice.discount_percent = discount_percent
    invoice.tax_rate_percent = tax_rate_percent
    invoice.notes = notes
    invoice.payment_instructions = payment_instructions

    rows = await _replace_line_items(db, invoice, line_items)
    _recalculate(invoice, rows)
    await db.commit()
    await db.refresh(invoice)
    return invoice


def _display_status_clause(display: str, today: date):
    """SQL twin of ``_display_status``: which invoices currently *show* as
    ``display``. An unknown label matches nothing, like the Python filter did."""
    due = Invoice.total_cents - Invoice.amount_paid_cents
    is_sent = Invoice.status.not_in((STATUS_VOID, STATUS_PAID, STATUS_DRAFT))
    overdue = and_(is_sent, due > 0, Invoice.due_date < today)
    partial = and_(is_sent, Invoice.amount_paid_cents > 0, Invoice.amount_paid_cents < Invoice.total_cents)
    if display in (STATUS_VOID, STATUS_PAID, STATUS_DRAFT):
        return Invoice.status == display
    if display == "overdue":
        return overdue
    if display == "partial":
        return and_(partial, not_(overdue))
    if display == STATUS_SENT:
        return and_(is_sent, not_(overdue), not_(partial))
    return false()


async def list_invoices(
    db: AsyncSession,
    agency_id: uuid.UUID,
    *,
    status_filter: str | None = None,
    client_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None,
    limit: int | None = None,
) -> list[tuple[Invoice, str, str | None]]:
    query = (
        select(Invoice, AgencyClient.name, Project.name)
        .join(AgencyClient, AgencyClient.id == Invoice.client_id)
        .outerjoin(Project, Project.id == Invoice.project_id)
        .where(Invoice.agency_id == agency_id)
    )
    if client_id is not None:
        query = query.where(Invoice.client_id == client_id)
    if project_id is not None:
        query = query.where(Invoice.project_id == project_id)
    if status_filter:
        query = query.where(_display_status_clause(status_filter, datetime.now(UTC).date()))
    query = query.order_by(Invoice.issue_date.desc(), Invoice.created_at.desc())
    if limit is not None:
        query = query.limit(limit)

    rows = (await db.execute(query)).all()
    return [(invoice, client_name, project_name) for invoice, client_name, project_name in rows]


async def get_invoice_context(
    db: AsyncSession, invoice: Invoice
) -> tuple[
    Agency,
    AgencyClient,
    str | None,
    AgencyBillingSettings,
    list[InvoiceLineItem],
    list[tuple[InvoicePayment, str | None]],
]:
    client = await db.get(AgencyClient, invoice.client_id)
    assert client is not None  # FK guarantees it
    project_name = None
    if invoice.project_id is not None:
        project = await db.get(Project, invoice.project_id)
        project_name = project.name if project else None

    agency = await db.get(Agency, invoice.agency_id)
    assert agency is not None
    settings = await get_or_create_billing_settings(db, agency)
    line_items = await _list_line_items(db, invoice.id)
    payments = await list_payments(db, invoice.id)
    return agency, client, project_name, settings, line_items, payments


# ---- Issue / void / delete --------------------------------------


async def issue_invoice(db: AsyncSession, invoice: Invoice, *, issued_by: User) -> Invoice:
    if invoice.status == STATUS_SENT or invoice.status == STATUS_PAID:
        return invoice
    if invoice.status == STATUS_VOID:
        raise HTTPException(status.HTTP_409_CONFLICT, "This invoice was voided")
    if (await _line_count(db, invoice.id)) == 0:
        raise HTTPException(status.HTTP_409_CONFLICT, "Add at least one line item before issuing")

    invoice.status = STATUS_SENT
    invoice.issued_at = datetime.now(UTC)
    invoice.issued_by_id = issued_by.id
    await _apply_payments(db, invoice)  # a draft could already carry payments
    await db.commit()
    await db.refresh(invoice)

    # Tell the person who drafted it that it's gone out, if that wasn't them.
    if invoice.created_by_id is not None:
        await notifications_service.notify(
            db,
            user_id=invoice.created_by_id,
            category=CATEGORY_INVOICING,
            event_type=EVENT_INVOICE_ISSUED,
            title=f"Invoice {invoice.number} was issued",
            body=f"{issued_by.full_name} issued it for {_format_money(invoice.total_cents, invoice.currency)}.",
            link=f"/invoices/{invoice.id}",
            agency_id=invoice.agency_id,
            actor=issued_by,
        )
    total = _format_money(invoice.total_cents, invoice.currency)
    await activity_service.log_agency_activity(
        db,
        invoice.agency_id,
        category=ACTIVITY_CATEGORY_INVOICING,
        event_type="invoice_issued",
        summary=f"{issued_by.full_name} issued invoice {invoice.number} for {total}",
        actor=issued_by,
        target_type="invoice",
        target_id=invoice.id,
        target_name=invoice.number,
    )
    return invoice


async def _line_count(db: AsyncSession, invoice_id: uuid.UUID) -> int:
    result = await db.execute(
        select(func.count()).select_from(InvoiceLineItem).where(InvoiceLineItem.invoice_id == invoice_id)
    )
    return result.scalar_one()


async def void_invoice(db: AsyncSession, invoice: Invoice, *, voided_by: User) -> Invoice:
    if invoice.status == STATUS_VOID:
        return invoice
    await _hold_for_staff(db, invoice)
    if invoice.status == STATUS_VOID:  # someone else got there first
        return invoice
    invoice.status = STATUS_VOID
    invoice.voided_at = datetime.now(UTC)
    invoice.voided_by_id = voided_by.id
    await db.commit()
    await db.refresh(invoice)

    await activity_service.log_agency_activity(
        db,
        invoice.agency_id,
        category=ACTIVITY_CATEGORY_INVOICING,
        event_type="invoice_voided",
        summary=f"{voided_by.full_name} voided invoice {invoice.number}",
        actor=voided_by,
        target_type="invoice",
        target_id=invoice.id,
        target_name=invoice.number,
    )
    return invoice


async def delete_invoice(db: AsyncSession, invoice: Invoice, *, actor: User | None = None) -> None:
    if invoice.status != STATUS_DRAFT:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only draft invoices can be deleted — void an issued one instead")
    agency_id = invoice.agency_id
    number = invoice.number
    await db.delete(invoice)
    await db.commit()

    await activity_service.log_agency_activity(
        db,
        agency_id,
        category=ACTIVITY_CATEGORY_INVOICING,
        event_type="invoice_deleted",
        summary=(
            f"{actor.full_name} deleted the draft invoice {number}"
            if actor
            else f"The draft invoice {number} was deleted"
        ),
        actor=actor,
        target_type="invoice",
        target_name=number,
    )


# ---- Payments ---------------------------------------------------


async def list_payments(db: AsyncSession, invoice_id: uuid.UUID) -> list[tuple[InvoicePayment, str | None]]:
    result = await db.execute(
        select(InvoicePayment, User.full_name)
        .outerjoin(User, User.id == InvoicePayment.recorded_by_id)
        .where(InvoicePayment.invoice_id == invoice_id)
        .order_by(InvoicePayment.paid_on, InvoicePayment.created_at)
    )
    return [(payment, name) for payment, name in result.all()]


async def _apply_payments(db: AsyncSession, invoice: Invoice) -> None:
    """Recompute amount_paid_cents and flip status sent <-> paid accordingly.
    Never touches a draft or a voided invoice's status."""
    total_paid = (
        await db.execute(
            select(func.coalesce(func.sum(InvoicePayment.amount_cents), 0)).where(
                InvoicePayment.invoice_id == invoice.id
            )
        )
    ).scalar_one()
    invoice.amount_paid_cents = int(total_paid)

    if invoice.status == STATUS_PAID and invoice.amount_paid_cents < invoice.total_cents:
        invoice.status = STATUS_SENT
    elif invoice.status == STATUS_SENT and invoice.amount_paid_cents >= invoice.total_cents:
        invoice.status = STATUS_PAID


async def add_payment(
    db: AsyncSession,
    invoice: Invoice,
    *,
    recorded_by: User | None,
    amount_cents: int,
    paid_on: date,
    method: str,
    reference: str | None,
    stripe_payment_intent_id: str | None = None,
    stripe_checkout_session_id: str | None = None,
    platform_fee_cents: int | None = None,
    stripe_fee_cents: int | None = None,
) -> InvoicePayment:
    """``recorded_by`` is only ``None`` for a Stripe-webhook-driven payment
    where the paying user couldn't be resolved from the Checkout session's
    metadata (e.g. their account was since deleted) — every other caller
    (staff manual entry, the portal-checkout webhook's normal path) passes a
    real user."""
    if invoice.status == STATUS_VOID:
        raise HTTPException(status.HTTP_409_CONFLICT, "This invoice was voided")
    payment = InvoicePayment(
        invoice_id=invoice.id,
        recorded_by_id=recorded_by.id if recorded_by else None,
        amount_cents=amount_cents,
        paid_on=paid_on,
        method=method,
        reference=reference,
        stripe_payment_intent_id=stripe_payment_intent_id,
        stripe_checkout_session_id=stripe_checkout_session_id,
        platform_fee_cents=platform_fee_cents,
        stripe_fee_cents=stripe_fee_cents,
    )
    db.add(payment)
    await db.flush()
    await _apply_payments(db, invoice)
    await db.commit()
    await db.refresh(payment)
    await db.refresh(invoice)

    # Notify the people who own this invoice (drafter + issuer) that money came in.
    stakeholders = {uid for uid in (invoice.created_by_id, invoice.issued_by_id) if uid is not None}
    fully_paid = invoice.status == STATUS_PAID
    # method "portal" (historical stub) / "stripe" (real Connect payment) both
    # mean the client paid it themselves through /portal — the copy reads as
    # an event ("X paid"), not a staff bookkeeping entry.
    via_portal = method in ("portal", "stripe")
    money = _format_money(amount_cents, invoice.currency)
    payer_name = recorded_by.full_name if recorded_by else "The client"
    await notifications_service.notify_many(
        db,
        user_ids=stakeholders,
        category=CATEGORY_INVOICING,
        event_type=EVENT_INVOICE_PAID,
        title=(
            f"Invoice {invoice.number} is paid in full"
            if fully_paid
            else f"Payment recorded for invoice {invoice.number}"
        ),
        body=(
            f"{payer_name} paid {money} through the client portal." if via_portal else f"{payer_name} recorded {money}."
        ),
        link=f"/invoices/{invoice.id}",
        agency_id=invoice.agency_id,
        actor=recorded_by,
    )
    await activity_service.log_agency_activity(
        db,
        invoice.agency_id,
        category=ACTIVITY_CATEGORY_INVOICING,
        event_type="invoice_paid_portal" if via_portal else "payment_recorded",
        summary=(
            (
                f"{payer_name} paid {money} on invoice {invoice.number} via the client portal"
                if via_portal
                else f"{payer_name} recorded a {money} payment on invoice {invoice.number}"
            )
            + (" — paid in full" if fully_paid else "")
        ),
        actor=recorded_by,
        target_type="invoice",
        target_id=invoice.id,
        target_name=invoice.number,
    )
    if fully_paid:
        # A proposal's deposit landing starts the work it was waiting on.
        # Imported here: proposals depends on invoicing, not the other way.
        from binx_api.modules.proposals import acceptance

        await acceptance.on_invoice_paid(db, invoice)
    return payment


async def add_manual_payment(
    db: AsyncSession,
    invoice: Invoice,
    *,
    recorded_by: User,
    amount_cents: int,
    paid_on: date,
    method: str,
    reference: str | None,
) -> InvoicePayment:
    """A payment staff record by hand. Any open payment page is for the old
    balance, so it's closed first."""
    await _hold_for_staff(db, invoice)
    return await add_payment(
        db,
        invoice,
        recorded_by=recorded_by,
        amount_cents=amount_cents,
        paid_on=paid_on,
        method=method,
        reference=reference,
    )


async def get_payment_or_404(db: AsyncSession, invoice_id: uuid.UUID, payment_id: uuid.UUID) -> InvoicePayment:
    result = await db.execute(
        select(InvoicePayment).where(InvoicePayment.id == payment_id, InvoicePayment.invoice_id == invoice_id)
    )
    payment = result.scalar_one_or_none()
    if payment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Payment not found")
    return payment


async def delete_payment(
    db: AsyncSession, invoice: Invoice, payment: InvoicePayment, *, actor: User | None = None
) -> None:
    amount = payment.amount_cents
    await db.delete(payment)
    await db.flush()
    await _apply_payments(db, invoice)
    await db.commit()

    await activity_service.log_agency_activity(
        db,
        invoice.agency_id,
        category=ACTIVITY_CATEGORY_INVOICING,
        event_type="payment_deleted",
        summary=(
            f"{actor.full_name} removed a {_format_money(amount, invoice.currency)} payment "
            f"from invoice {invoice.number}"
            if actor
            else f"A {_format_money(amount, invoice.currency)} payment was removed from invoice {invoice.number}"
        ),
        actor=actor,
        target_type="invoice",
        target_id=invoice.id,
        target_name=invoice.number,
    )


# ---- Summary --------------------------------------------------


async def agency_invoice_summary(db: AsyncSession, agency_id: uuid.UUID, *, client_id: uuid.UUID | None = None) -> dict:
    today = datetime.now(UTC).date()
    this_year = today.year

    # All the invoice totals come from one aggregate query rather than loading
    # every invoice into Python.
    due = Invoice.total_cents - Invoice.amount_paid_cents
    issued = Invoice.status.in_((STATUS_SENT, STATUS_PAID))
    open_ = and_(issued, due > 0)
    inv_query = select(
        func.count().filter(issued),
        func.coalesce(func.sum(Invoice.total_cents).filter(issued), 0),
        func.coalesce(func.sum(due).filter(open_), 0),
        func.coalesce(func.sum(due).filter(and_(open_, Invoice.due_date < today)), 0),
        func.count().filter(and_(open_, Invoice.due_date < today)),
        func.count().filter(open_),
        func.count().filter(Invoice.status == STATUS_DRAFT),
    ).where(Invoice.agency_id == agency_id, Invoice.status != STATUS_VOID)
    if client_id is not None:
        inv_query = inv_query.where(Invoice.client_id == client_id)
    issued_count, lifetime_billed, outstanding, overdue, overdue_count, open_count, draft_count = (
        await db.execute(inv_query)
    ).one()
    lifetime_billed, outstanding, overdue = int(lifetime_billed), int(outstanding), int(overdue)
    average_invoice = round(lifetime_billed / issued_count) if issued_count else 0

    # Money collected — from payment dates, across this agency's (non-void) invoices.
    monthly: dict[str, int] = {}
    keys: list[tuple[str, str]] = []
    for offset in range(11, -1, -1):
        month = (today.month - offset - 1) % 12 + 1
        year = today.year + (today.month - offset - 1) // 12
        key = f"{year}-{month:02d}"
        label = date(2000, month, 1).strftime("%b")
        keys.append((key, label))
        monthly[key] = 0

    pay_year = func.extract("year", InvoicePayment.paid_on)
    pay_month = func.extract("month", InvoicePayment.paid_on)
    pay_query = (
        select(pay_year, pay_month, func.sum(InvoicePayment.amount_cents))
        .join(Invoice, Invoice.id == InvoicePayment.invoice_id)
        .where(Invoice.agency_id == agency_id, Invoice.status != STATUS_VOID)
        .group_by(pay_year, pay_month)
    )
    if client_id is not None:
        pay_query = pay_query.where(Invoice.client_id == client_id)
    paid_this_year = 0
    for year, month, amount in (await db.execute(pay_query)).all():
        year, month, amount = int(year), int(month), int(amount)
        if year == this_year:
            paid_this_year += amount
        bucket = f"{year}-{month:02d}"
        if bucket in monthly:
            monthly[bucket] += amount

    return {
        "outstanding_cents": outstanding,
        "overdue_cents": overdue,
        "paid_this_year_cents": paid_this_year,
        "lifetime_billed_cents": lifetime_billed,
        "average_invoice_cents": average_invoice,
        "draft_count": draft_count,
        "open_count": open_count,
        "overdue_count": overdue_count,
        "monthly_paid": [{"label": label, "value": round(monthly[key] / 100)} for key, label in keys],
    }
