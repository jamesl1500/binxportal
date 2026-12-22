"""
Seed a fixed, known dataset for the binx-web Playwright E2E suite.

Idempotent: every run tears the demo agency and demo users down and rebuilds
them, so a test pass always starts from the same state. It talks to whatever
``DATABASE_URL`` resolves to (``.env`` in local dev), going through the real
service functions so the rows are wired exactly as the app would wire them —
the same rationale as ``tests/factories.py``.

    uv run binx-api-seed-e2e

The credentials and slugs it creates are consumed by
``apps/binx-web/e2e/fixtures.ts`` — keep the two in sync.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from sqlalchemy import or_, select

logger = logging.getLogger("binx_api.seed_e2e")

# --- Fixed demo data -------------------------------------------------------
# Mirrored in apps/binx-web/e2e/fixtures.ts.

PASSWORD = "e2e-Passw0rd!"  # noqa: S105 - throwaway local/CI seed credential

# `.test` / `.example` TLDs are rejected by pydantic's EmailStr (email-validator
# treats them as special-use), so the demo accounts live on example.com — the
# same domain the pytest suite uses.
STAFF_EMAIL = "e2e-owner@northlight.example.com"
STAFF_USER_NAME = "e2e_owner"
STAFF_NAME = "Morgan Reyes"

CLIENT_EMAIL = "e2e-client@fjordandfield.example.com"
CLIENT_USER_NAME = "e2e_client"
CLIENT_CONTACT_NAME = "Priya Nair"

TEAMMATE_EMAIL = "e2e-teammate@northlight.example.com"
TEAMMATE_USER_NAME = "e2e_teammate"
TEAMMATE_NAME = "Sam Okafor"

AGENCY_NAME = "Northlight Studio"
CLIENT_NAME = "Fjord & Field"
PROJECT_NAME = "Brand & Website Refresh"

# A second agency, on the Starter plan, for the sales flows (lead portals,
# turning a signed proposal into a client). Kept apart from Northlight so
# those specs can add clients without touching Northlight's Free-plan
# numbers, which other specs assert on.
SALES_EMAIL = "e2e-sales@harborlane.example.com"
SALES_USER_NAME = "e2e_sales"
SALES_NAME = "Riley Chen"
SALES_AGENCY_NAME = "Harbor Lane Studio"
# Harbor Lane's own client with a portal contact, for signing in the portal.
SALES_CLIENT_NAME = "Pine & Co"
BUYER_EMAIL = "e2e-buyer@pineandco.example.com"
BUYER_USER_NAME = "e2e_buyer"
BUYER_NAME = "Jordan Pike"

# A third agency, on Scale (no limits), for the staff user journeys
# (e2e/journeys/*.spec.ts). Each journey creates its own clients, projects,
# invoices and people, so it must never run into the plan caps the Northlight
# specs assert on. Everyone a journey creates gets an address on one of these
# domains, and every seed run removes them all.
JOURNEYS_AGENCY_NAME = "Cedar Works"
JOURNEYS_OWNER_EMAIL = "e2e-journeys@cedarworks.example.com"
JOURNEYS_OWNER_USER_NAME = "e2e_journeys"
JOURNEYS_OWNER_NAME = "Avery Stone"
JOURNEYS_MEMBER_EMAIL = "e2e-journeys-member@cedarworks.example.com"
JOURNEYS_MEMBER_USER_NAME = "e2e_journeys_member"
JOURNEYS_MEMBER_NAME = "Jamie Park"
JOURNEYS_EMAIL_DOMAINS = ("@cedarworks.example.com", "@cedar-clients.example.com")
# Agencies the staff auth journeys open by signing up (journeys/helpers.ts).
JOURNEYS_SIGNUP_AGENCY_PREFIX = "Larkspur Studio "
# Optional: a Stripe *test-mode* connected account that has finished
# onboarding, so the invoicing journey can pay through real Stripe Checkout.
# Read from the environment or binx-api's .env; without it (or without
# Stripe keys) that step skips.
JOURNEYS_STRIPE_ACCOUNT_ENV = "E2E_STRIPE_CONNECT_ACCOUNT_ID"

DEMO_EMAILS = [
    STAFF_EMAIL,
    CLIENT_EMAIL,
    TEAMMATE_EMAIL,
    SALES_EMAIL,
    BUYER_EMAIL,
    JOURNEYS_OWNER_EMAIL,
    JOURNEYS_MEMBER_EMAIL,
]
DEMO_USER_NAMES = [
    STAFF_USER_NAME,
    CLIENT_USER_NAME,
    TEAMMATE_USER_NAME,
    SALES_USER_NAME,
    BUYER_USER_NAME,
    JOURNEYS_OWNER_USER_NAME,
    JOURNEYS_MEMBER_USER_NAME,
]

# Every PageCoachmark id in binx-web (grep `<PageCoachmark`). The welcome tour and
# these popups open a modal over the app on first visit, which would intercept
# every click in the suite — so the staff demo users start with all of it seen.
_TUTORIAL_POPUP_IDS = [
    "clients-new",
    "dashboard-my-work",
    "invoices-new",
    "leads-new",
    "messages-new",
    "projects-new",
    "team-invitations",
]

_PORTAL_TOUR_IDS = ["portal-welcome"]

# The Milanote-style showcase canvas (also what the marketing screenshots
# capture): a column of logo directions out for client review, a to-do list
# backed by the project's real tasks, a nested moodboard, a link, a file and
# connector lines.
_LOGO_DIRECTIONS = [
    ("Direction A — bold geometric wordmark, single colour.", "#ffffff"),
    ("Direction B — hand-drawn monogram with a warm, coastal palette.", "#fef9c3"),
    ("Direction C — minimal mark that still reads at 16px favicon size.", "#dbeafe"),
]
# Existing seeded tasks pulled onto the canvas to-do list (so the Kanban's
# task counts don't change).
_CHECKLIST_TASKS = [
    "Kick-off workshop notes",
    "Competitive audit",
    "Logo refinement",
    "Colour + type system",
    "Homepage wireframe",
]
_MOODBOARD_NOTES = [
    (40, 40, "Coastal, warm neutrals, lots of air.", "#fef3c7"),
    (300, 40, "Photography: natural light, real product in use.", "#ffffff"),
    (40, 230, "Type: a confident serif for headlines, quiet sans for body.", "#ede9fe"),
]

_PALETTE = [
    ("Sea glass", "#dcfce7"),
    ("Driftwood", "#f1f5f9"),
    ("Harbour blue", "#dbeafe"),
    ("Sandstone", "#fef9c3"),
]


async def _offline_preview(url: str) -> dict:
    """Seed link cards without a network round-trip (CI runs this offline)."""
    return {
        "url": url,
        "title": "Fjord & Field — current website",
        "description": "The site we're replacing: product range, stockists and the journal.",
        "image": None,
        "site_name": "fjordandfield.example.com",
    }


async def _run() -> None:
    # Imported lazily so ``get_settings()`` / the engine bind after the process
    # environment (``.env``) is fully loaded.
    from binx_api.core.database import async_session_factory
    from binx_api.modules.agencies.models import Agency, AgencyMember
    from binx_api.modules.agencies.service import create_agency_with_owner, create_client
    from binx_api.modules.boards import link_preview
    from binx_api.modules.boards.service import (
        add_comment,
        attach_task,
        create_item,
        decide_approval,
        file_card_content,
        get_or_create_board,
        request_approval,
        resolve_board,
        save_board_file,
        toggle_reaction,
    )
    from binx_api.modules.client_portal.models import ClientContact
    from binx_api.modules.invoicing.schemas import LineItemInput
    from binx_api.modules.invoicing.service import create_invoice, issue_invoice

    # Proposals reference kickoff templates; load those models so the mapper
    # can resolve the foreign key (the app does this through its routers).
    from binx_api.modules.kickoffs import models as _kickoff_models  # noqa: F401
    from binx_api.modules.messaging.service import create_conversation, post_message
    from binx_api.modules.projects.service import create_project, create_task, get_project_board, move_task
    from binx_api.modules.users.models import User
    from binx_api.modules.users.service import create_user, update_tutorial_progress

    async def verified_user(user_name: str, email: str, full_name: str):
        account = await create_user(db, user_name=user_name, email=email, full_name=full_name, password=PASSWORD)
        account.is_verified = True
        account.is_active = True
        await db.commit()
        await db.refresh(account)
        return account

    async with async_session_factory() as db:
        # --- Wipe any previous run ---------------------------------------
        agencies = (
            (
                await db.execute(
                    select(Agency).where(
                        Agency.name.in_([AGENCY_NAME, SALES_AGENCY_NAME, JOURNEYS_AGENCY_NAME])
                        | Agency.name.startswith(JOURNEYS_SIGNUP_AGENCY_PREFIX)
                    )
                )
            )
            .scalars()
            .all()
        )
        for agency in agencies:
            await db.delete(agency)  # cascades to members, clients, projects, invoices, boards, conversations
        journey_people = or_(*(User.email.endswith(domain) for domain in JOURNEYS_EMAIL_DOMAINS))
        stale_users = (
            (
                await db.execute(
                    select(User).where(
                        User.email.in_(DEMO_EMAILS) | User.user_name.in_(DEMO_USER_NAMES) | journey_people
                    )
                )
            )
            .scalars()
            .all()
        )
        for stale in stale_users:
            await db.delete(stale)
        await db.commit()

        # --- Users -----------------------------------------------------------
        owner = await verified_user(STAFF_USER_NAME, STAFF_EMAIL, STAFF_NAME)
        teammate = await verified_user(TEAMMATE_USER_NAME, TEAMMATE_EMAIL, TEAMMATE_NAME)
        client_contact_user = await verified_user(CLIENT_USER_NAME, CLIENT_EMAIL, CLIENT_CONTACT_NAME)
        for staff_user in (owner, teammate):
            await update_tutorial_progress(
                db, staff_user, tour_completed=True, dismissed_popups=list(_TUTORIAL_POPUP_IDS)
            )
        # The client portal's first-visit tour is a modal too. Only the tour —
        # the getting-started checklist is an inline card, so it stays visible
        # (lib/portal-insights.ts owns these ids).
        await update_tutorial_progress(
            db, client_contact_user, tour_completed=False, dismissed_popups=list(_PORTAL_TOUR_IDS)
        )

        # --- Agency + team --------------------------------------------------
        agency = await create_agency_with_owner(db, owner=owner, name=AGENCY_NAME)

        db.add(AgencyMember(agency_id=agency.id, user_id=teammate.id, role="member"))
        await db.commit()

        # --- Client + portal contact --------------------------------------
        client = await create_client(
            db,
            agency,
            name=CLIENT_NAME,
            primary_contact_name=CLIENT_CONTACT_NAME,
            primary_contact_email=CLIENT_EMAIL,
            primary_contact_phone="+1 555 0142",
            website="https://fjordandfield.example.com",
            notes="Sustainable outdoor apparel. Founder-led, quick to give feedback.",
            billing_email="ap@fjordandfield.example.com",
            billing_address="24 Harbour Road\nPortland, ME 04101",
        )
        second_client = await create_client(
            db,
            agency,
            name="Kestrel Coffee",
            primary_contact_name="Dana Lowe",
            primary_contact_email="dana@kestrel.example.com",
            primary_contact_phone=None,
            website="https://kestrel.example.com",
            notes=None,
        )
        db.add(ClientContact(agency_id=agency.id, client_id=client.id, user_id=client_contact_user.id, is_primary=True))
        client_contact_user.was_portal_contact = True
        await db.commit()

        # --- Project + board of tasks -----------------------------------
        project = await create_project(
            db,
            agency,
            created_by=owner,
            client_id=client.id,
            name=PROJECT_NAME,
            description="Full rebrand and a new marketing site on the portal-linked stack.",
            status_="active",
            start_date=None,
            due_date=(datetime.now(UTC) + timedelta(days=45)).date(),
        )
        await create_project(
            db,
            agency,
            created_by=owner,
            client_id=second_client.id,
            name="Packaging system",
            description=None,
            status_="planning",
            start_date=None,
            due_date=None,
        )

        board_lists = await get_project_board(db, project.id)
        columns = [task_list for task_list, _ in board_lists]  # To Do / In Progress / Done (seeded order)
        task_titles = [
            "Kick-off workshop notes",
            "Competitive audit",
            "Brand territory concepts",
            "Logo refinement",
            "Colour + type system",
            "Homepage wireframe",
            "Homepage visual design",
            "About + Contact pages",
            "Component library in code",
            "Content migration",
            "Accessibility pass",
            "Launch checklist",
        ]
        # Column index per task: 2 = Done, 1 = In progress, 0 = To do.
        layout = [2, 2, 1, 1] + [0] * (len(task_titles) - 4)
        tasks_by_title = {}
        for title, col_index in zip(task_titles, layout, strict=True):
            task = tasks_by_title[title] = await create_task(
                db,
                project,
                list_id=columns[0].id,
                title=title,
                description=None,
                due_date=None,
                assignee_id=(owner.id if col_index != 0 else None),
            )
            if col_index != 0:
                await move_task(db, task, list_id=columns[col_index].id, position=0)

        # --- Collaboration canvas (Milanote-style showcase) -----------------
        board = await get_or_create_board(db, project)

        async def card(type_, x, y, *, width=None, height=None, content=None, color=None, actor=owner, **kw):
            return await create_item(
                db,
                board,
                project,
                actor=actor,
                author_kind="client" if actor is client_contact_user else "agency",
                type_=type_,
                x=float(x),
                y=float(y),
                width=width,
                height=height,
                content=content or {},
                color=color,
                **kw,
            )

        column = await card("column", 40, 30, width=260.0, content={"title": "Logo directions"}, color="#4f46e5")
        directions = [
            await card("note", 0, 0, height=110.0, content={"text": text}, color=color, parent_id=column.id)
            for text, color in _LOGO_DIRECTIONS
        ]
        # The whole column goes to the client for review; they've already
        # signed off on one direction and are weighing the other two.
        await request_approval(db, column, project, actor=owner)
        await decide_approval(db, directions[2], project, decider=client_contact_user, decision="approved", note=None)
        await toggle_reaction(db, directions[1], project, user=client_contact_user, kind="❤️")
        await toggle_reaction(db, directions[1], project, user=owner, kind="👍")
        await add_comment(
            db,
            directions[1],
            project,
            author=client_contact_user,
            author_kind="client",
            body="Love the warmth here — can we see it on the packaging too?",
        )

        checklist = await card("todo", 340, 30, width=280.0, content={"title": "Brand launch checklist"})
        for title in _CHECKLIST_TASKS:
            await attach_task(db, checklist, project, tasks_by_title[title])

        moodboard = await card("board", 340, 330, width=280.0, content={"title": "Moodboard"}, color="#10b981")
        mood = await resolve_board(db, project, uuid.UUID(json.loads(moodboard.content)["board_id"]))
        notes = []
        for x, y, text, color in _MOODBOARD_NOTES:
            note = await create_item(
                db,
                mood,
                project,
                actor=owner,
                type_="note",
                x=float(x),
                y=float(y),
                width=230.0,
                height=150.0,
                content={"text": text},
                color=color,
            )
            notes.append(note)
        # The last note on the moodboard goes out for approval.
        await request_approval(db, notes[-1], project, actor=owner)
        palette = await create_item(
            db,
            mood,
            project,
            actor=owner,
            type_="column",
            x=580.0,
            y=40.0,
            width=230.0,
            height=None,
            content={"title": "Palette"},
            color="#0ea5e9",
        )
        for text, color in _PALETTE:
            await create_item(
                db,
                mood,
                project,
                actor=owner,
                type_="note",
                x=0.0,
                y=0.0,
                width=None,
                height=70.0,
                content={"text": text},
                color=color,
                parent_id=palette.id,
            )

        brief = await save_board_file(
            db,
            project,
            uploaded_by=owner,
            file_name="Brand guidelines v2.pdf",
            content=b"%PDF-1.4\n% Fjord & Field brand guidelines (demo)\n",
            mime_type="application/pdf",
        )
        await card("file", 340, 440, width=280.0, height=72.0, content=file_card_content(brief))

        kickoff = await card(
            "note",
            680,
            30,
            width=250.0,
            height=170.0,
            content={
                "text": "Kick-off notes\n\n• Launch before the spring range\n"
                "• Keep it warm, never twee\n• Packaging follows the logo"
            },
            color="#dcfce7",
        )
        original_preview = link_preview.fetch_preview
        link_preview.fetch_preview = _offline_preview
        try:
            await card("link", 680, 240, width=270.0, content={"url": "https://fjordandfield.example.com"})
        finally:
            link_preview.fetch_preview = original_preview
        await card(
            "note",
            680,
            395,
            width=250.0,
            height=115.0,
            content={"text": "Love concept 2 — can we see it on the About page too?"},
            color="#fde68a",
            actor=client_contact_user,
        )
        await card("line", 0, 0, content={"from": str(kickoff.id), "to": str(checklist.id), "arrow": "end"})
        await card("line", 0, 0, content={"from": str(column.id), "to": str(checklist.id), "arrow": "end"})

        # --- Invoice (issued) --------------------------------------------
        invoice = await create_invoice(
            db,
            agency,
            created_by=owner,
            client_id=client.id,
            project_id=project.id,
            issue_date=None,
            due_date=None,
            discount_amount_cents=None,
            discount_percent=None,
            tax_rate_percent=Decimal("0"),
            notes="Thanks for the partnership — payment details below.",
            payment_instructions="Bank transfer to Northlight Studio, sort 00-00-00, acct 1234 5678.",
            line_items=[
                LineItemInput(
                    description="Brand identity — discovery & concepts", quantity=Decimal("1"), unit_price_cents=280_000
                ),
                LineItemInput(
                    description="Website design (5 templates)", quantity=Decimal("1"), unit_price_cents=420_000
                ),
                LineItemInput(description="Front-end build", quantity=Decimal("18"), unit_price_cents=12_500),
            ],
        )
        await issue_invoice(db, invoice, issued_by=owner)
        await create_invoice(
            db,
            agency,
            created_by=owner,
            client_id=client.id,
            project_id=None,
            issue_date=None,
            due_date=None,
            discount_amount_cents=None,
            discount_percent=None,
            tax_rate_percent=Decimal("0"),
            notes=None,
            payment_instructions=None,
            line_items=[
                LineItemInput(description="Retainer — August", quantity=Decimal("1"), unit_price_cents=150_000)
            ],
        )

        # --- Conversations -------------------------------------------------
        team_thread = await create_conversation(
            db,
            agency,
            creator=owner,
            kind="group",
            title="Refresh — internal",
            participant_user_ids=[teammate.id],
            client_id=None,
            project_id=project.id,
            initial_message="Kicking this off — concepts due to the client Thursday.",
        )
        await post_message(
            db, team_thread, sender=teammate, body="On it. I'll start the competitive audit today.", uploads=[]
        )

        client_thread = await create_conversation(
            db,
            agency,
            creator=owner,
            kind="group",
            title="Fjord & Field ↔ Northlight",
            participant_user_ids=[],
            client_id=client.id,
            project_id=None,
            initial_message="Hi Priya — first round of brand concepts is in the canvas whenever you have a moment.",
        )
        await post_message(
            db,
            client_thread,
            sender=client_contact_user,
            body="Amazing, taking a look now. Concept 2 is really strong.",
            uploads=[],
        )

        # --- The sales agency (Starter) ---------------------------------------
        from binx_api.modules.billing.service import get_or_create_subscription

        seller = await verified_user(SALES_USER_NAME, SALES_EMAIL, SALES_NAME)
        await update_tutorial_progress(db, seller, tour_completed=True, dismissed_popups=list(_TUTORIAL_POPUP_IDS))
        sales_agency = await create_agency_with_owner(db, owner=seller, name=SALES_AGENCY_NAME)
        # Set directly rather than through change_plan, which (rightly) refuses
        # paid plans when Stripe is configured: this is seed data, not a sale.
        subscription = await get_or_create_subscription(db, sales_agency.id)
        subscription.plan = "starter"
        # Live in-app toasts for signatures and lead questions would pop up
        # over whatever page this user's specs have open at the time; the
        # specs check the pages, not the toasts.
        from binx_api.modules.users.models import UserNotificationSettings

        db.add(UserNotificationSettings(user_id=seller.id, inapp_team=False, inapp_invoicing=False))
        await db.commit()

        buyer = await verified_user(BUYER_USER_NAME, BUYER_EMAIL, BUYER_NAME)
        await update_tutorial_progress(db, buyer, tour_completed=False, dismissed_popups=list(_PORTAL_TOUR_IDS))
        sales_client = await create_client(
            db,
            sales_agency,
            name=SALES_CLIENT_NAME,
            primary_contact_name=BUYER_NAME,
            primary_contact_email=BUYER_EMAIL,
            primary_contact_phone=None,
            website=None,
            notes=None,
        )
        db.add(ClientContact(agency_id=sales_agency.id, client_id=sales_client.id, user_id=buyer.id, is_primary=True))
        buyer.was_portal_contact = True
        await db.commit()

        await _seed_showcase(
            db,
            agency=agency,
            owner=owner,
            client=client,
            second_client=second_client,
            sales_agency=sales_agency,
            seller=seller,
        )

        await _seed_journeys_agency(db, verified_user)

    logger.info("Seed complete: agency=%r staff=%s client=%s", AGENCY_NAME, STAFF_EMAIL, CLIENT_EMAIL)


# The proposals, services and lead portal the marketing screenshots show
# (e2e/capture-marketing.spec.ts). Titles are mirrored there.
SHOWCASE_PROPOSAL = "Brand & website refresh, phase two"
SHOWCASE_SIGNED_PROPOSAL = "Kestrel Coffee packaging refresh"
SHOWCASE_LEAD = "Alder & Oak"


async def _seed_showcase(db, *, agency, owner, client, second_client, sales_agency, seller) -> None:
    from binx_api.core import email as email_module
    from binx_api.modules.lead_portal import service as lead_portal_service
    from binx_api.modules.leads.service import create_lead
    from binx_api.modules.proposals import completion as proposals_completion
    from binx_api.modules.proposals import service as proposals_service
    from binx_api.modules.proposals.schemas import ProposalLineItemInput
    from binx_api.modules.services.schemas import ServiceCreate
    from binx_api.modules.services.service import create_service

    # Signing a proposal emails both parties; seed data must never send real
    # mail (the seed runs with the developer's .env, SES included).
    async def _no_email(**kwargs) -> None:
        logger.info("seed: skipped email %r", kwargs.get("subject"))

    email_module.send_email = _no_email

    catalog = {}
    for name, pricing, price, description in (
        (
            "Brand strategy",
            "fixed",
            650_000,
            "Two discovery workshops, a competitor review and a positioning document your team can use.",
        ),
        (
            "Website design & build",
            "fixed",
            1_800_000,
            "Up to eight templates, designed and built on your CMS, with launch support.",
        ),
        ("Design retainer", "monthly", 250_000, "Up to 20 hours of design a month, with priority turnaround."),
    ):
        catalog[name] = await create_service(
            db,
            agency.id,
            ServiceCreate(name=name, description=description, pricing_type=pricing, unit_price_cents=price),
            actor=owner,
        )

    def line(name: str, quantity: str = "1") -> ProposalLineItemInput:
        service = catalog[name]
        return ProposalLineItemInput(
            description=service.name,
            details=service.description,
            quantity=Decimal(quantity),
            unit_price_cents=service.unit_price_cents,
            service_id=service.id,
            billing="monthly" if service.pricing_type == "monthly" else "one_time",
        )

    # Sent, awaiting the client's signature (with a document attached).
    proposal = await proposals_service.create_proposal(
        db,
        agency,
        created_by=owner,
        lead_id=None,
        client_id=client.id,
        title=SHOWCASE_PROPOSAL,
        recipient_name=CLIENT_CONTACT_NAME,
        recipient_email=CLIENT_EMAIL,
        content=(
            "Phase two takes the new identity online: a sharper positioning, a site that sells the range, "
            "and a monthly retainer to keep it moving."
        ),
        currency="USD",
        tax_rate_percent=Decimal("0"),
        valid_until=datetime.now(UTC) + timedelta(days=21),
        line_items=[line("Brand strategy"), line("Website design & build"), line("Design retainer")],
        requires_countersign=True,
        deposit_percent=Decimal("30"),
    )
    await proposals_service.add_attachment(
        db,
        proposal,
        uploaded_by=owner,
        file_name="Statement of work.pdf",
        content=b"%PDF-1.4\n% Fjord & Field: statement of work, phase two\n",
        mime_type="application/pdf",
    )
    await proposals_service.send_proposal(db, proposal, sent_by=owner, recipient_email=None)

    # Signed by the client and countersigned by the agency.
    signed = await proposals_service.create_proposal(
        db,
        agency,
        created_by=owner,
        lead_id=None,
        client_id=second_client.id,
        title=SHOWCASE_SIGNED_PROPOSAL,
        recipient_name="Dana Lowe",
        recipient_email="dana@kestrel.example.com",
        content="New bag and box designs for the spring range.",
        currency="USD",
        tax_rate_percent=Decimal("0"),
        valid_until=None,
        line_items=[line("Brand strategy")],
        requires_countersign=True,
    )
    signed = await proposals_service.send_proposal(db, signed, sent_by=owner, recipient_email=None)
    signed = await proposals_service.sign_proposal(
        db,
        signed,
        signer_name="Dana Lowe",
        signer_email="dana@kestrel.example.com",
        ip_address="203.0.113.24",
        user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 Safari/605.1.15",
        consent=True,
        document_hash=signed.document_hash,
    )
    await proposals_service.countersign_proposal(
        db,
        signed,
        user=owner,
        ip_address="198.51.100.7",
        user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
        consent=True,
        document_hash=signed.document_hash,
    )
    # In the app this runs after the countersign request answers.
    await proposals_completion.process(db, signed.id)

    # Harbor Lane: a lead with their portal on, a proposal and a conversation.
    lead = await create_lead(
        db,
        sales_agency,
        actor=seller,
        name=SHOWCASE_LEAD,
        contact_name="Maya Lindqvist",
        contact_email="maya@alderandoak.example.com",
        contact_phone=None,
        website="https://alderandoak.example.com",
        source="referral",
        estimated_value_cents=2_400_000,
        notes=None,
    )
    lead_proposal = await proposals_service.create_proposal(
        db,
        sales_agency,
        created_by=seller,
        lead_id=lead.id,
        client_id=None,
        title="Brand identity for Alder & Oak",
        recipient_name="Maya Lindqvist",
        recipient_email="maya@alderandoak.example.com",
        content="A new identity for the furniture range, from naming through to packaging.",
        currency="USD",
        tax_rate_percent=Decimal("0"),
        valid_until=datetime.now(UTC) + timedelta(days=14),
        line_items=[
            ProposalLineItemInput(description="Brand identity", quantity=Decimal("1"), unit_price_cents=1_600_000),
            ProposalLineItemInput(description="Packaging system", quantity=Decimal("1"), unit_price_cents=800_000),
        ],
        deposit_percent=Decimal("25"),
        create_project_on_accept=True,
    )
    await proposals_service.send_proposal(db, lead_proposal, sent_by=seller, recipient_email=None)
    portal = await lead_portal_service.enable_portal(
        db,
        sales_agency,
        lead,
        actor=seller,
        welcome_message=(
            "Thanks for the great conversation last week. Your proposal is below, and you can ask us "
            "anything right here before you sign."
        ),
    )
    await lead_portal_service.post_lead_message(
        db, portal, lead, body="Does the identity include a refresh of our product labels?", author_name=None
    )
    await lead_portal_service.post_agency_reply(
        db,
        sales_agency,
        portal,
        lead,
        body="It does. The packaging system covers labels, swing tags and the shipping boxes.",
        actor=seller,
    )


def _journeys_stripe_account_id() -> str | None:
    """The optional test-mode connected account for the journeys agency, from
    the environment first, then binx-api's own ``.env`` (where the Stripe
    test keys already live)."""
    import os
    from pathlib import Path

    from dotenv import dotenv_values

    value = os.environ.get(JOURNEYS_STRIPE_ACCOUNT_ENV)
    if value is None:
        env_file = Path(__file__).resolve().parents[3] / ".env"
        value = dotenv_values(env_file).get(JOURNEYS_STRIPE_ACCOUNT_ENV) if env_file.exists() else None
    return (value or "").strip() or None


async def _seed_journeys_agency(db, verified_user) -> None:
    """Cedar Works: an owner and one member, on Scale, and nothing else. The
    journey specs build everything they need through the UI."""
    from binx_api.core.config import get_settings
    from binx_api.modules.agencies.models import AgencyMember
    from binx_api.modules.agencies.service import create_agency_with_owner
    from binx_api.modules.billing.service import get_or_create_subscription
    from binx_api.modules.invoicing import service as invoicing_service
    from binx_api.modules.users.models import UserNotificationSettings
    from binx_api.modules.users.service import update_tutorial_progress

    owner = await verified_user(JOURNEYS_OWNER_USER_NAME, JOURNEYS_OWNER_EMAIL, JOURNEYS_OWNER_NAME)
    member = await verified_user(JOURNEYS_MEMBER_USER_NAME, JOURNEYS_MEMBER_EMAIL, JOURNEYS_MEMBER_NAME)
    for person in (owner, member):
        await update_tutorial_progress(db, person, tour_completed=True, dismissed_popups=list(_TUTORIAL_POPUP_IDS))

    agency = await create_agency_with_owner(db, owner=owner, name=JOURNEYS_AGENCY_NAME)
    db.add(AgencyMember(agency_id=agency.id, user_id=member.id, role="member"))
    subscription = await get_or_create_subscription(db, agency.id)
    subscription.plan = "scale"  # set directly, as for Harbor Lane above
    # Live toasts for the owner's own invoicing and team events would cover
    # the buttons the journeys click next.
    db.add(UserNotificationSettings(user_id=owner.id, inapp_team=False, inapp_invoicing=False))
    await db.commit()

    account_id = _journeys_stripe_account_id()
    if account_id and get_settings().stripe_secret_key:
        billing_settings = await invoicing_service.get_or_create_billing_settings(db, agency)
        billing_settings.stripe_connect_account_id = account_id
        billing_settings.stripe_connect_created_by_user_id = owner.id
        billing_settings.stripe_connect_created_at = datetime.now(UTC)
        await db.commit()
        # Reads the account's live status from Stripe (charges enabled or not).
        settings_row = await invoicing_service.get_connect_status(db, agency, refresh=True)
        logger.info(
            "Journeys agency uses Stripe account %s (charges enabled: %s)",
            account_id,
            settings_row.stripe_connect_charges_enabled,
        )


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    asyncio.run(_run())


if __name__ == "__main__":
    main()
