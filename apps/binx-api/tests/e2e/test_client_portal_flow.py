"""
End-to-end tests for the client portal: staff invite a contact, the contact
onboards with their own account, and the `/portal/*` surface is scoped to
that one client — projects, invoices (Stripe Connect checkout + webhook),
and client-linked messages.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
import stripe
from sqlalchemy import select

from binx_api.core import stripe_client
from binx_api.modules.client_portal.models import ClientInvitation
from binx_api.modules.invoicing import service as invoicing_service
from binx_api.modules.invoicing.service import issue_invoice
from binx_api.modules.messaging.service import create_conversation
from binx_api.modules.users import service as users_service
from tests.conftest import auth_headers, extract_token
from tests.factories import make_agency, make_client, make_invoice, make_project, make_task, make_user
from tests.stripe_helpers import sign_stripe_payload

pytestmark = pytest.mark.e2e

PNG = ("avatar.png", b"\x89PNG\r\n\x1a\nfake", "image/png")


@pytest.fixture
async def portal_setup(db_session):
    """An agency with one client, one issued invoice, and one project."""
    owner = await make_user(db_session, full_name="Olivia Owner", email="olivia@agency.example")
    agency = await make_agency(db_session, owner=owner, name="Pixel Forge")
    client = await make_client(db_session, agency=agency, name="Northwind Traders")
    project = await make_project(db_session, agency=agency, created_by=owner, client=client, name="Rebrand")
    invoice = await make_invoice(db_session, agency=agency, created_by=owner, client=client)
    await issue_invoice(db_session, invoice, issued_by=owner)
    return {"owner": owner, "agency": agency, "client": client, "project": project, "invoice": invoice}


async def _invite_and_accept(client, db_session, email_outbox, agency_id, client_id, owner, contact_email):
    invite = await client.post(
        f"/agencies/{agency_id}/clients/{client_id}/contacts/invitations",
        json={"email": contact_email},
        headers=auth_headers(owner),
    )
    assert invite.status_code == 201, invite.text
    token = extract_token(email_outbox[-1].body)

    contact_user = await make_user(db_session, full_name="Casey Client", email=contact_email)
    accept = await client.post("/portal/invitations/accept", json={"token": token}, headers=auth_headers(contact_user))
    assert accept.status_code == 200, accept.text
    return contact_user, accept.json()


class TestOnboarding:
    async def test_invite_accept_and_scoped_context(self, client, db_session, email_outbox, portal_setup) -> None:
        s = portal_setup
        contact_user, ctx = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey@northwind.example"
        )

        assert ctx["agency"]["name"] == "Pixel Forge"
        assert ctx["client"]["name"] == "Northwind Traders"
        assert ctx["contact"]["is_primary"] is True

        # /portal/context is the same, and gated.
        again = await client.get("/portal/context", headers=auth_headers(contact_user))
        assert again.status_code == 200
        assert again.json()["client"]["id"] == str(s["client"].id)

    async def test_a_non_contact_account_is_forbidden(self, client, db_session, portal_setup) -> None:
        stranger = await make_user(db_session, email="stranger@example.com")
        for path in (
            "/portal/context",
            "/portal/projects",
            "/portal/invoices",
            "/portal/proposals",
            "/portal/conversations",
        ):
            r = await client.get(path, headers=auth_headers(stranger))
            assert r.status_code == 403, path


class TestAgencySearch:
    async def test_suggests_matching_agencies_without_an_account(self, client, db_session, portal_setup) -> None:
        other_owner = await make_user(db_session, email="other@agency.example", user_name="otherowner")
        await make_agency(db_session, owner=other_owner, name="Forge & Pixel Co")
        await make_agency(db_session, owner=other_owner, name="Unrelated Studio")

        response = await client.get("/portal/agencies/search", params={"q": "pixel"})

        assert response.status_code == 200
        # Names that start with the text come first; only id + name are exposed.
        assert [match["name"] for match in response.json()] == ["Pixel Forge", "Forge & Pixel Co"]
        assert set(response.json()[0]) == {"id", "name"}
        assert response.json()[0]["id"] == str(portal_setup["agency"].id)

    async def test_returns_nothing_for_short_or_wildcard_queries(self, client, portal_setup) -> None:
        # One character, blank, and LIKE wildcards must not list agencies.
        for query in ["p", " ", "", "%%", "__", "%i%"]:
            response = await client.get("/portal/agencies/search", params={"q": query})
            assert response.status_code == 200
            assert response.json() == [], query

    async def test_caps_the_number_of_suggestions(self, client, db_session, portal_setup) -> None:
        for index in range(8):
            await make_agency(db_session, owner=portal_setup["owner"], name=f"Pixel Studio {index}")

        response = await client.get("/portal/agencies/search", params={"q": "pixel"})

        assert len(response.json()) == 6


class TestSelfServiceResend:
    EMAIL = "casey@northwind.example"

    async def _invite(self, client, db_session, portal_setup, *, age=timedelta(minutes=10)):
        """Staff invite EMAIL; the invitation is then aged past the resend cooldown."""
        invite = await client.post(
            f"/agencies/{portal_setup['agency'].id}/clients/{portal_setup['client'].id}/contacts/invitations",
            json={"email": self.EMAIL},
            headers=auth_headers(portal_setup["owner"]),
        )
        assert invite.status_code == 201, invite.text
        invitation = await db_session.scalar(select(ClientInvitation).where(ClientInvitation.email == self.EMAIL))
        invitation.updated_at = datetime.now(UTC) - age
        await db_session.commit()
        return invitation

    async def _resend(self, client, **overrides):
        body = {"email": self.EMAIL, "agency_name": "Pixel Forge", **overrides}
        return await client.post("/portal/invitations/resend", json=body)

    async def test_resends_an_active_invitation_with_a_working_link(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        invitation = await self._invite(client, db_session, portal_setup)
        expires_at = invitation.expires_at
        old_token = extract_token(email_outbox[-1].body)

        # Name and email are matched case-insensitively.
        response = await self._resend(client, agency_name="pixel forge", email="Casey@Northwind.example")

        assert response.status_code == 200
        assert len(email_outbox) == 2
        assert email_outbox[-1].to == self.EMAIL
        new_token = extract_token(email_outbox[-1].body)
        assert new_token != old_token
        preview = await client.get("/portal/invitations/preview", params={"token": new_token})
        assert preview.status_code == 200
        assert preview.json()["client_name"] == "Northwind Traders"
        # The earlier link is retired, and the invitee can't extend the expiry.
        assert (await client.get("/portal/invitations/preview", params={"token": old_token})).status_code == 400
        await db_session.refresh(invitation)
        assert invitation.expires_at == expires_at

    async def test_answers_the_same_and_sends_nothing_when_there_is_no_active_match(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        invitation = await self._invite(client, db_session, portal_setup)
        matched = (await self._resend(client)).json()
        sent = len(email_outbox)

        async def expect_silence(**overrides) -> None:
            invitation.updated_at = datetime.now(UTC) - timedelta(minutes=10)
            await db_session.commit()
            response = await self._resend(client, **overrides)
            assert response.status_code == 200
            assert response.json() == matched
            assert len(email_outbox) == sent, overrides

        # Someone else's email, a different agency, and a partial agency name.
        await expect_silence(email="stranger@example.com")
        await expect_silence(agency_name="Unrelated Studio")
        await expect_silence(agency_name="Pixel")
        await expect_silence(agency_id=str(portal_setup["client"].id))

        # Revoked.
        invitation.status = "revoked"
        await db_session.commit()
        await expect_silence()

        # Expired.
        invitation.status = "pending"
        invitation.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        await db_session.commit()
        await expect_silence()

    async def test_matches_by_agency_id_when_one_was_picked(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        await self._invite(client, db_session, portal_setup)

        # The id wins over whatever text is in the name field.
        response = await self._resend(client, agency_name="typo", agency_id=str(portal_setup["agency"].id))

        assert response.status_code == 200
        assert len(email_outbox) == 2

    async def test_will_not_resend_the_same_invitation_again_straight_away(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        await self._invite(client, db_session, portal_setup)

        await self._resend(client)
        await self._resend(client)

        assert len(email_outbox) == 2  # the original + one resend


class TestPortalReads:
    async def test_projects_and_invoices_are_scoped_to_the_client(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        s = portal_setup
        # A second client + its own project/invoice the contact must NOT see.
        other = await make_client(db_session, agency=s["agency"], name="Globex")
        await make_project(db_session, agency=s["agency"], created_by=s["owner"], client=other, name="Secret")

        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey2@northwind.example"
        )

        projects = (await client.get("/portal/projects", headers=auth_headers(contact_user))).json()
        assert [p["name"] for p in projects] == ["Rebrand"]
        assert "progress" in projects[0]

        invoices = (await client.get("/portal/invoices", headers=auth_headers(contact_user))).json()
        assert len(invoices) == 1
        assert invoices[0]["client_id"] == str(s["client"].id)
        assert invoices[0]["display_status"] in ("sent", "overdue")

    async def test_task_board_lists_columns_and_tasks_without_assignee(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        s = portal_setup
        task = await make_task(db_session, project=s["project"], title="Design the homepage")
        contact_user, _ = await _invite_and_accept(
            client,
            db_session,
            email_outbox,
            s["agency"].id,
            s["client"].id,
            s["owner"],
            "casey-board@northwind.example",
        )

        resp = await client.get(f"/portal/projects/{s['project'].id}/board", headers=auth_headers(contact_user))
        assert resp.status_code == 200, resp.text
        columns = resp.json()
        assert [c["name"] for c in columns] == ["To Do", "In Progress", "Done"]

        task_payload = next(t for col in columns for t in col["tasks"] if t["id"] == str(task.id))
        assert task_payload["title"] == "Design the homepage"
        # Trimmed the same way as everywhere else in the portal — no assignee,
        # no internal fields beyond title/description/due date.
        assert set(task_payload.keys()) == {"id", "title", "description", "due_date", "position"}

    async def test_task_board_is_scoped_to_the_client(self, client, db_session, email_outbox, portal_setup) -> None:
        s = portal_setup
        other_client = await make_client(db_session, agency=s["agency"], name="Globex")
        other_project = await make_project(
            db_session, agency=s["agency"], created_by=s["owner"], client=other_client, name="Secret"
        )
        contact_user, _ = await _invite_and_accept(
            client,
            db_session,
            email_outbox,
            s["agency"].id,
            s["client"].id,
            s["owner"],
            "casey-board2@northwind.example",
        )

        resp = await client.get(f"/portal/projects/{other_project.id}/board", headers=auth_headers(contact_user))
        assert resp.status_code == 404

    async def test_pay_invoice_requires_stripe_connect(self, client, db_session, email_outbox, portal_setup) -> None:
        """No Connect onboarding yet -> a real 409, not a silent fake success."""
        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey3@northwind.example"
        )

        blocked = await client.post(f"/portal/invoices/{s['invoice'].id}/pay", headers=auth_headers(contact_user))
        assert blocked.status_code == 409

    async def test_pay_invoice_starts_checkout_once_connected(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey4@northwind.example"
        )

        billing_settings = await invoicing_service.get_or_create_billing_settings(db_session, s["agency"])
        billing_settings.stripe_connect_account_id = "acct_test123"
        billing_settings.stripe_connect_charges_enabled = True
        await db_session.commit()

        captured: dict = {}

        async def fake_create_checkout_session(params, *, stripe_account=None):
            captured["params"] = params
            captured["stripe_account"] = stripe_account
            return SimpleNamespace(id="cs_new", url="https://checkout.stripe.test/fake-session")

        monkeypatch.setattr(invoicing_service.stripe_client, "create_checkout_session", fake_create_checkout_session)

        started = await client.post(f"/portal/invoices/{s['invoice'].id}/pay", headers=auth_headers(contact_user))
        assert started.status_code == 200, started.text
        assert started.json() == {"checkout_url": "https://checkout.stripe.test/fake-session"}
        assert captured["stripe_account"] == "acct_test123"
        assert captured["params"]["mode"] == "payment"
        assert captured["params"]["metadata"]["invoice_id"] == str(s["invoice"].id)
        # Stripe fills {CHECKOUT_SESSION_ID} in on redirect, for the return
        # page's direct confirmation.
        assert captured["params"]["success_url"].endswith("?checkout=success&session_id={CHECKOUT_SESSION_ID}")

        # An already-paid invoice can't be paid again — unaffected by the
        # Stripe rewrite, still a plain 400 before ever calling Stripe.
        s["invoice"].status = "paid"
        await db_session.commit()
        again = await client.post(f"/portal/invoices/{s['invoice'].id}/pay", headers=auth_headers(contact_user))
        assert again.status_code == 400

    async def test_connect_webhook_records_the_payment(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey5@northwind.example"
        )

        billing_settings = await invoicing_service.get_or_create_billing_settings(db_session, s["agency"])
        billing_settings.stripe_connect_account_id = "acct_test123"
        await db_session.commit()

        monkeypatch.setattr(stripe_client.settings, "stripe_connect_webhook_secret", "whsec_test_fake")

        # Captured up front: the dedupe rollback on the replayed delivery
        # below expires every object in this shared test session, so touching
        # an ORM instance's attributes again afterward needs an `await` — the
        # plain strings captured here avoid that entirely.
        invoice_id = str(s["invoice"].id)
        contact_headers = auth_headers(contact_user)
        contact_full_name = contact_user.full_name
        balance = s["invoice"].total_cents - s["invoice"].amount_paid_cents
        event_payload = {
            "id": "evt_test_1",
            "type": "checkout.session.completed",
            "account": "acct_test123",
            "data": {
                "object": {
                    "object": "checkout.session",
                    "id": "cs_test_1",
                    "mode": "payment",
                    "status": "complete",
                    "payment_status": "paid",
                    "amount_total": balance,
                    "payment_intent": "pi_test_1",
                    "metadata": {
                        "invoice_id": invoice_id,
                        "agency_id": str(s["agency"].id),
                        "paid_by_user_id": str(contact_user.id),
                    },
                }
            },
        }
        body, signature = sign_stripe_payload(event_payload, "whsec_test_fake")

        delivered = await client.post("/webhooks/stripe/connect", content=body, headers={"stripe-signature": signature})
        assert delivered.status_code == 200

        paid = await client.get(f"/portal/invoices/{invoice_id}", headers=contact_headers)
        paid_body = paid.json()
        assert paid_body["status"] == "paid"
        assert paid_body["payments"][0]["method"] == "stripe"
        assert paid_body["payments"][0]["recorded_by_name"] == contact_full_name

        # A redelivered event (Stripe retries on anything but a 2xx) must not
        # double-record the payment.
        replayed = await client.post("/webhooks/stripe/connect", content=body, headers={"stripe-signature": signature})
        assert replayed.status_code == 200
        again = await client.get(f"/portal/invoices/{invoice_id}", headers=contact_headers)
        assert len(again.json()["payments"]) == 1

    async def test_connect_webhook_rejects_bad_signature(self, client, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(stripe_client.settings, "stripe_connect_webhook_secret", "whsec_test_fake")
        body, _ = sign_stripe_payload({"id": "evt_x", "type": "account.updated"}, "whsec_wrong_secret")
        resp = await client.post("/webhooks/stripe/connect", content=body, headers={"stripe-signature": "t=1,v1=bad"})
        assert resp.status_code == 400


def _fake_session(invoice_id: str, agency_id: str, paid_by: str, **overrides):
    """A stand-in for a retrieved stripe.checkout.Session: just the fields
    confirm/record read (``metadata`` needs ``to_dict()`` like StripeObject)."""
    metadata = {"invoice_id": invoice_id, "agency_id": agency_id, "paid_by_user_id": paid_by}
    fields = {
        "id": "cs_test_confirm",
        "mode": "payment",
        "status": "complete",
        "payment_status": "paid",
        "amount_total": 0,
        "payment_intent": "pi_test_confirm",
        "metadata": SimpleNamespace(to_dict=lambda: dict(metadata)),
    }
    fields.update(overrides)
    return SimpleNamespace(**fields)


def _checkout_event(event_id, event_type, *, invoice_id, agency_id, paid_by, amount, payment_status="paid"):
    return {
        "id": event_id,
        "type": event_type,
        "account": "acct_test123",
        "data": {
            "object": {
                "object": "checkout.session",
                "id": f"cs_{event_id}",
                "mode": "payment",
                "status": "complete",
                "payment_status": payment_status,
                "amount_total": amount,
                "payment_intent": "pi_shared",
                "metadata": {"invoice_id": invoice_id, "agency_id": agency_id, "paid_by_user_id": paid_by},
            }
        },
    }


class TestPortalPaymentConfirmation:
    """The return-page confirmation, plus Connect payments that arrive on the
    platform endpoint: the two ways a paid invoice used to stay unpaid."""

    async def _connected(self, client, db_session, email_outbox, s, email):
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], email
        )
        billing_settings = await invoicing_service.get_or_create_billing_settings(db_session, s["agency"])
        billing_settings.stripe_connect_account_id = "acct_test123"
        billing_settings.stripe_connect_charges_enabled = True
        await db_session.commit()
        return contact_user

    async def test_confirm_records_a_paid_session_once(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        s = portal_setup
        contact_user = await self._connected(client, db_session, email_outbox, s, "pay1@northwind.example")
        invoice_id, agency_id = str(s["invoice"].id), str(s["agency"].id)
        balance = s["invoice"].total_cents - s["invoice"].amount_paid_cents
        headers = auth_headers(contact_user)
        paid_by = str(contact_user.id)
        seen: dict = {}

        async def fake_retrieve(session_id, *, stripe_account=None):
            seen["args"] = (session_id, stripe_account)
            return _fake_session(invoice_id, agency_id, paid_by, amount_total=balance)

        monkeypatch.setattr(invoicing_service.stripe_client, "retrieve_checkout_session", fake_retrieve)

        url = f"/portal/invoices/{invoice_id}/pay/confirm"
        first = await client.post(url, json={"session_id": "cs_test_confirm"}, headers=headers)
        assert first.status_code == 200, first.text
        body = first.json()
        assert body["outcome"] == "paid"
        assert body["invoice"]["status"] == "paid"
        assert body["invoice"]["amount_due_cents"] == 0
        assert seen["args"] == ("cs_test_confirm", "acct_test123")

        # Refreshing the return page (or the webhook landing too) never double-records.
        second = await client.post(url, json={"session_id": "cs_test_confirm"}, headers=headers)
        assert second.json()["outcome"] == "paid"
        assert len(second.json()["invoice"]["payments"]) == 1

    @pytest.mark.parametrize(
        ("session_status", "outcome"),
        [("complete", "processing"), ("expired", "failed"), ("open", "open")],
    )
    async def test_confirm_reports_unsettled_sessions_without_recording(
        self,
        client,
        db_session,
        email_outbox,
        portal_setup,
        monkeypatch: pytest.MonkeyPatch,
        session_status,
        outcome,
    ) -> None:
        s = portal_setup
        contact_user = await self._connected(
            client, db_session, email_outbox, s, f"pay-{session_status}@northwind.example"
        )
        invoice_id, agency_id, paid_by = str(s["invoice"].id), str(s["agency"].id), str(contact_user.id)

        async def fake_retrieve(session_id, *, stripe_account=None):
            return _fake_session(invoice_id, agency_id, paid_by, status=session_status, payment_status="unpaid")

        monkeypatch.setattr(invoicing_service.stripe_client, "retrieve_checkout_session", fake_retrieve)
        resp = await client.post(
            f"/portal/invoices/{invoice_id}/pay/confirm",
            json={"session_id": "cs_x"},
            headers=auth_headers(contact_user),
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["outcome"] == outcome
        assert resp.json()["invoice"]["payments"] == []

    async def test_confirm_refuses_a_session_for_another_invoice(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        s = portal_setup
        contact_user = await self._connected(client, db_session, email_outbox, s, "pay-other@northwind.example")
        agency_id, paid_by = str(s["agency"].id), str(contact_user.id)

        async def fake_retrieve(session_id, *, stripe_account=None):
            return _fake_session("00000000-0000-0000-0000-000000000000", agency_id, paid_by)

        monkeypatch.setattr(invoicing_service.stripe_client, "retrieve_checkout_session", fake_retrieve)
        resp = await client.post(
            f"/portal/invoices/{s['invoice'].id}/pay/confirm",
            json={"session_id": "cs_elsewhere"},
            headers=auth_headers(contact_user),
        )
        assert resp.status_code == 404

    async def test_platform_endpoint_records_a_connect_invoice_payment(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """`stripe listen --forward-to .../platform` without
        --forward-connect-to delivers Connect events here. This used to 200
        without recording anything."""
        s = portal_setup
        contact_user = await self._connected(client, db_session, email_outbox, s, "pay-platform@northwind.example")
        monkeypatch.setattr(stripe_client.settings, "stripe_webhook_secret", "whsec_platform_fake")
        invoice_id = str(s["invoice"].id)
        headers = auth_headers(contact_user)
        payload = _checkout_event(
            "evt_platform_1",
            "checkout.session.completed",
            invoice_id=invoice_id,
            agency_id=str(s["agency"].id),
            paid_by=str(contact_user.id),
            amount=s["invoice"].total_cents - s["invoice"].amount_paid_cents,
        )
        body, signature = sign_stripe_payload(payload, "whsec_platform_fake")
        resp = await client.post("/webhooks/stripe/platform", content=body, headers={"stripe-signature": signature})
        assert resp.status_code == 200

        paid = (await client.get(f"/portal/invoices/{invoice_id}", headers=headers)).json()
        assert paid["status"] == "paid"
        assert paid["payments"][0]["method"] == "stripe"

    async def test_async_payment_is_recorded_only_once_it_settles(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        s = portal_setup
        contact_user = await self._connected(client, db_session, email_outbox, s, "pay-async@northwind.example")
        monkeypatch.setattr(stripe_client.settings, "stripe_connect_webhook_secret", "whsec_test_fake")
        invoice_id = str(s["invoice"].id)
        headers = auth_headers(contact_user)
        common = {
            "invoice_id": invoice_id,
            "agency_id": str(s["agency"].id),
            "paid_by": str(contact_user.id),
            "amount": s["invoice"].total_cents - s["invoice"].amount_paid_cents,
        }

        pending_event = _checkout_event("evt_async_1", "checkout.session.completed", payment_status="unpaid", **common)
        body, signature = sign_stripe_payload(pending_event, "whsec_test_fake")
        await client.post("/webhooks/stripe/connect", content=body, headers={"stripe-signature": signature})
        pending = (await client.get(f"/portal/invoices/{invoice_id}", headers=headers)).json()
        assert pending["payments"] == []

        settled_event = _checkout_event("evt_async_2", "checkout.session.async_payment_succeeded", **common)
        body, signature = sign_stripe_payload(settled_event, "whsec_test_fake")
        await client.post("/webhooks/stripe/connect", content=body, headers={"stripe-signature": signature})
        settled = (await client.get(f"/portal/invoices/{invoice_id}", headers=headers)).json()
        assert settled["status"] == "paid"
        assert len(settled["payments"]) == 1

    @pytest.mark.parametrize("endpoint", ["connect", "platform"])
    async def test_a_failed_async_payment_tells_the_client_and_the_agency_once(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch, endpoint: str
    ) -> None:
        """A bank debit the client was told was processing, turned down days
        later. It used to be dropped, so nobody found out."""
        s = portal_setup
        contact_user = await self._connected(client, db_session, email_outbox, s, "pay-fails@northwind.example")
        monkeypatch.setattr(stripe_client.settings, "stripe_connect_webhook_secret", "whsec_test_fake")
        monkeypatch.setattr(stripe_client.settings, "stripe_webhook_secret", "whsec_test_fake")
        invoice_id = str(s["invoice"].id)
        # Built now: the redelivery rolls back this shared session, which
        # expires the user objects.
        owner_headers, contact_headers = auth_headers(s["owner"]), auth_headers(contact_user)
        event = _checkout_event(
            "evt_async_failed",
            "checkout.session.async_payment_failed",
            invoice_id=invoice_id,
            agency_id=str(s["agency"].id),
            paid_by=str(contact_user.id),
            amount=s["invoice"].total_cents,
            payment_status="unpaid",
        )
        page = f"http://frontend.test/portal/invoices/{invoice_id}"
        event["data"]["object"]["cancel_url"] = f"{page}?checkout=cancel"
        email_outbox.clear()
        body, signature = sign_stripe_payload(event, "whsec_test_fake")
        for _ in range(2):  # Stripe redelivers
            resp = await client.post(
                f"/webhooks/stripe/{endpoint}", content=body, headers={"stripe-signature": signature}
            )
            assert resp.status_code == 200

        [email] = email_outbox
        assert email.to == "pay-fails@northwind.example"
        assert "didn't go through" in email.subject
        # Back to the invoice, without the "you cancelled" message.
        assert email.body.endswith(f"Pay again: {page}")

        notifications = (await client.get("/notifications", headers=owner_headers)).json()
        items = notifications["items"] if isinstance(notifications, dict) else notifications
        failed = [item for item in items if item["event_type"] == "invoice_payment_failed"]
        assert len(failed) == 1
        assert failed[0]["link"] == f"/invoices/{invoice_id}"

        invoice = (await client.get(f"/portal/invoices/{invoice_id}", headers=contact_headers)).json()
        assert invoice["status"] == "sent"
        assert invoice["payments"] == []

    async def test_a_failed_payment_is_not_chased_once_the_invoice_is_paid(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        s = portal_setup
        contact_user = await self._connected(client, db_session, email_outbox, s, "pay-twice@northwind.example")
        monkeypatch.setattr(stripe_client.settings, "stripe_connect_webhook_secret", "whsec_test_fake")
        common = {
            "invoice_id": str(s["invoice"].id),
            "agency_id": str(s["agency"].id),
            "paid_by": str(contact_user.id),
            "amount": s["invoice"].total_cents,
        }
        email_outbox.clear()
        for event in (
            _checkout_event("evt_card_ok", "checkout.session.completed", **common),
            _checkout_event("evt_bank_no", "checkout.session.async_payment_failed", payment_status="unpaid", **common),
        ):
            body, signature = sign_stripe_payload(event, "whsec_test_fake")
            resp = await client.post("/webhooks/stripe/connect", content=body, headers={"stripe-signature": signature})
            assert resp.status_code == 200
        assert email_outbox == []

    async def test_an_expired_checkout_leaves_the_invoice_payable(
        self, client, db_session, email_outbox, portal_setup, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        s = portal_setup
        contact_user = await self._connected(client, db_session, email_outbox, s, "pay-left@northwind.example")
        monkeypatch.setattr(stripe_client.settings, "stripe_connect_webhook_secret", "whsec_test_fake")
        invoice_id = str(s["invoice"].id)
        event = _checkout_event(
            "evt_expired",
            "checkout.session.expired",
            invoice_id=invoice_id,
            agency_id=str(s["agency"].id),
            paid_by=str(contact_user.id),
            amount=s["invoice"].total_cents,
            payment_status="unpaid",
        )
        event["data"]["object"].update(status="expired", payment_intent=None)
        email_outbox.clear()
        body, signature = sign_stripe_payload(event, "whsec_test_fake")
        resp = await client.post("/webhooks/stripe/connect", content=body, headers={"stripe-signature": signature})
        assert resp.status_code == 200
        assert email_outbox == []

        async def fake_create(params, *, stripe_account=None):
            return SimpleNamespace(id="cs_new", url="https://checkout.stripe.test/again")

        monkeypatch.setattr(invoicing_service.stripe_client, "create_checkout_session", fake_create)
        again = await client.post(f"/portal/invoices/{invoice_id}/pay", headers=auth_headers(contact_user))
        assert again.status_code == 200
        assert again.json()["checkout_url"] == "https://checkout.stripe.test/again"


class TestPaymentProcessing:
    """A bank debit clears days after checkout. Until it does, the invoice
    can't be paid a second time."""

    @pytest.fixture
    async def s(self, client, db_session, email_outbox, portal_setup, monkeypatch):
        setup = portal_setup
        contact = await TestPortalPaymentConfirmation()._connected(
            client, db_session, email_outbox, setup, "bank@northwind.example"
        )
        monkeypatch.setattr(stripe_client.settings, "stripe_connect_webhook_secret", "whsec_test_fake")
        monkeypatch.setattr(stripe_client.settings, "stripe_secret_key", "sk_test_fake")
        # What Stripe says when asked; tests change it as the payment moves on.
        stripe_says = {"intent": "processing", "payment_status": "unpaid"}
        ids = (str(setup["invoice"].id), str(setup["agency"].id), str(contact.id))
        amount = setup["invoice"].total_cents - setup["invoice"].amount_paid_cents

        async def fake_intent(intent_id, params=None, *, stripe_account=None):
            return SimpleNamespace(status=stripe_says["intent"], latest_charge=None)

        async def fake_session(session_id, *, stripe_account=None):
            return _fake_session(*ids, id=session_id, payment_status=stripe_says["payment_status"], amount_total=amount)

        async def fake_create(params, *, stripe_account=None):
            return SimpleNamespace(id="cs_new", url="https://checkout.stripe.test/again")

        monkeypatch.setattr(stripe_client, "retrieve_payment_intent", fake_intent)
        monkeypatch.setattr(stripe_client, "retrieve_checkout_session", fake_session)
        monkeypatch.setattr(stripe_client, "create_checkout_session", fake_create)
        headers, owner_headers = auth_headers(contact), auth_headers(setup["owner"])
        url = f"/portal/invoices/{ids[0]}"

        async def send(event_id, event_type, **kwargs):
            event = _checkout_event(
                event_id, event_type, invoice_id=ids[0], agency_id=ids[1], paid_by=ids[2], amount=amount, **kwargs
            )
            event["data"]["object"].update(id="cs_bank", cancel_url=None)
            body, signature = sign_stripe_payload(event, "whsec_test_fake")
            resp = await client.post("/webhooks/stripe/connect", content=body, headers={"stripe-signature": signature})
            assert resp.status_code == 200, resp.text

        async def submit():
            await send("evt_submitted", "checkout.session.completed", payment_status="unpaid")

        async def read():
            return (await client.get(url, headers=headers)).json()

        async def pay():
            return await client.post(f"{url}/pay", headers=headers)

        return SimpleNamespace(
            send=send,
            submit=submit,
            read=read,
            pay=pay,
            says=stripe_says,
            url=url,
            headers=headers,
            staff_url=f"/agencies/{ids[1]}/invoices/{ids[0]}",
            owner_headers=owner_headers,
        )

    async def test_it_blocks_paying_again_until_it_settles(self, client, s) -> None:
        await s.submit()
        assert (await s.read())["payment_processing_since"] is not None
        staff = (await client.get(s.staff_url, headers=s.owner_headers)).json()
        assert staff["payment_processing_since"] is not None
        refused = await s.pay()
        assert refused.status_code == 409
        assert "already processing" in refused.json()["detail"]

        s.says.update(intent="succeeded", payment_status="paid")
        await s.send("evt_settled", "checkout.session.async_payment_succeeded")
        invoice = await s.read()
        assert invoice["status"] == "paid"
        assert invoice["payment_processing_since"] is None
        assert len(invoice["payments"]) == 1

    async def test_a_failure_makes_it_payable_again(self, s) -> None:
        await s.submit()
        s.says.update(intent="requires_payment_method")
        await s.send("evt_refused", "checkout.session.async_payment_failed", payment_status="unpaid")
        assert (await s.read())["payment_processing_since"] is None
        assert (await s.pay()).status_code == 200

    async def test_the_return_page_marks_it_without_the_webhook(self, client, s) -> None:
        resp = await client.post(f"{s.url}/pay/confirm", json={"session_id": "cs_bank"}, headers=s.headers)
        assert resp.json()["outcome"] == "processing"
        assert resp.json()["invoice"]["payment_processing_since"] is not None
        assert (await s.pay()).status_code == 409

    async def test_micro_deposit_verification_still_counts_as_processing(self, s) -> None:
        s.says.update(intent="requires_action")
        await s.submit()
        assert (await s.pay()).status_code == 409

    async def test_events_out_of_order_dont_leave_it_stuck(self, s) -> None:
        s.says.update(intent="requires_payment_method")
        await s.send("evt_refused", "checkout.session.async_payment_failed", payment_status="unpaid")
        await s.submit()  # the older "completed" event, delivered late
        assert (await s.read())["payment_processing_since"] is None

    @pytest.mark.parametrize(
        ("intent", "payment_status", "status"),
        [("succeeded", "paid", "paid"), ("requires_payment_method", "unpaid", "sent")],
    )
    async def test_opening_the_invoice_catches_up_when_the_webhook_never_came(
        self, s, intent, payment_status, status
    ) -> None:
        await s.submit()
        s.says.update(intent=intent, payment_status=payment_status)
        invoice = await s.read()
        assert invoice["status"] == status
        assert invoice["payment_processing_since"] is None


class TestOpenCheckouts:
    """A payment page stays payable for a day. Anything that changes what's
    owed closes it first, so it can't take a second payment."""

    @pytest.fixture
    async def s(self, client, db_session, email_outbox, portal_setup, monkeypatch):
        setup = portal_setup
        contact = await TestPortalPaymentConfirmation()._connected(
            client, db_session, email_outbox, setup, "tabs@northwind.example"
        )
        monkeypatch.setattr(stripe_client.settings, "stripe_secret_key", "sk_test_fake")
        ids = (str(setup["invoice"].id), str(setup["agency"].id), str(contact.id))
        amount = setup["invoice"].total_cents - setup["invoice"].amount_paid_cents
        sessions: dict[str, dict] = {}
        world = {"down": None, "intent": "processing"}

        async def create(params, *, stripe_account=None):
            session_id = f"cs_{len(sessions) + 1}"
            sessions[session_id] = {"status": "open", "payment_status": "unpaid"}
            return SimpleNamespace(id=session_id, url=f"https://checkout.stripe.test/{session_id}")

        async def expire(session_id, *, stripe_account=None):
            if world["down"]:
                raise world["down"]
            if sessions[session_id]["status"] != "open":
                raise stripe.InvalidRequestError("Only Checkout Sessions with a status of open can be expired", None)
            sessions[session_id]["status"] = "expired"

        async def retrieve(session_id, *, stripe_account=None):
            if world["down"]:
                raise world["down"]
            return _fake_session(*ids, id=session_id, amount_total=amount, **sessions[session_id])

        async def intent(intent_id, params=None, *, stripe_account=None):
            return SimpleNamespace(status=world["intent"], latest_charge=None)

        monkeypatch.setattr(stripe_client, "create_checkout_session", create)
        monkeypatch.setattr(stripe_client, "expire_checkout_session", expire)
        monkeypatch.setattr(stripe_client, "retrieve_checkout_session", retrieve)
        monkeypatch.setattr(stripe_client, "retrieve_payment_intent", intent)
        headers, owner_headers = auth_headers(contact), auth_headers(setup["owner"])
        staff_url = f"/agencies/{ids[1]}/invoices/{ids[0]}"

        async def pay():
            return await client.post(f"/portal/invoices/{ids[0]}/pay", headers=headers)

        async def void():
            return await client.post(f"{staff_url}/void", headers=owner_headers)

        async def record(cents=100):
            return await client.post(
                f"{staff_url}/payments",
                json={"amount_cents": cents, "paid_on": "2026-12-18", "method": "check"},
                headers=owner_headers,
            )

        async def read():
            return (await client.get(staff_url, headers=owner_headers)).json()

        return SimpleNamespace(pay=pay, void=void, record=record, read=read, sessions=sessions, world=world)

    async def test_a_second_checkout_closes_the_first(self, s) -> None:
        assert (await s.pay()).status_code == 200
        assert (await s.read())["payment_processing_since"] is None  # open isn't processing
        assert (await s.pay()).json()["checkout_url"].endswith("cs_2")
        assert [session["status"] for session in s.sessions.values()] == ["expired", "open"]

    async def test_a_checkout_that_expired_by_itself_is_replaced(self, s) -> None:
        await s.pay()
        s.sessions["cs_1"]["status"] = "expired"
        assert (await s.pay()).status_code == 200

    async def test_a_checkout_already_paid_is_recorded_instead(self, s) -> None:
        await s.pay()
        s.sessions["cs_1"].update(status="complete", payment_status="paid")
        assert (await s.pay()).status_code == 409
        assert len(s.sessions) == 1
        invoice = await s.read()
        assert invoice["status"] == "paid"
        assert len(invoice["payments"]) == 1

    async def test_voiding_closes_the_open_checkout(self, s) -> None:
        await s.pay()
        assert (await s.void()).json()["status"] == "void"
        assert s.sessions["cs_1"]["status"] == "expired"

    async def test_recording_a_payment_closes_the_open_checkout(self, s) -> None:
        await s.pay()
        assert (await s.record()).status_code == 201
        assert s.sessions["cs_1"]["status"] == "expired"

    @pytest.mark.parametrize("action", ["void", "record"])
    async def test_staff_are_stopped_while_a_bank_payment_clears(self, s, action) -> None:
        await s.pay()
        s.sessions["cs_1"].update(status="complete")  # submitted, and no webhook yet
        refused = await getattr(s, action)()
        assert refused.status_code == 409
        assert "already processing" in refused.json()["detail"]
        invoice = await s.read()
        assert invoice["status"] == "sent"
        assert invoice["payment_processing_since"] is not None

        s.world["intent"] = "requires_payment_method"  # the bank refused it
        assert (await getattr(s, action)()).status_code in (200, 201)

    @pytest.mark.parametrize("action", ["void", "record"])
    async def test_staff_hear_about_a_payment_that_just_came_in(self, s, action) -> None:
        await s.pay()
        s.sessions["cs_1"].update(status="complete", payment_status="paid")
        refused = await getattr(s, action)()
        assert refused.status_code == 409
        assert "just come in" in refused.json()["detail"]
        assert (await s.read())["status"] == "paid"

    async def test_nothing_changes_when_stripe_cant_be_reached(self, s) -> None:
        await s.pay()
        s.world["down"] = stripe.APIConnectionError("down")
        assert (await s.void()).status_code == 503
        assert (await s.pay()).status_code == 503
        assert (await s.read())["status"] == "sent"

    @pytest.mark.parametrize("processing", [False, True])
    @pytest.mark.parametrize(
        "error",
        [
            stripe.PermissionError("no access"),
            stripe.InvalidRequestError("No such checkout.session", None, code="resource_missing"),
        ],
        ids=["disconnected", "replaced"],
    )
    async def test_losing_the_stripe_account_doesnt_lock_the_invoice(self, s, error, processing) -> None:
        await s.pay()
        if processing:
            s.sessions["cs_1"].update(status="complete")
            assert (await s.void()).status_code == 409
        s.world["down"] = error
        assert (await s.void()).json()["status"] == "void"


class TestPortalMessages:
    async def test_client_linked_thread_is_visible_and_repliable(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey4@northwind.example"
        )

        # Staff start a client-linked thread AFTER the contact exists — they
        # don't list the contact (not an agency member); the client link
        # auto-adds them.
        convo = await create_conversation(
            db_session,
            s["agency"],
            creator=s["owner"],
            kind="group",
            title="Rebrand chat",
            participant_user_ids=[],
            client_id=s["client"].id,
            project_id=None,
            initial_message="Kicking things off.",
        )

        listing = (await client.get("/portal/conversations", headers=auth_headers(contact_user))).json()
        assert [c["id"] for c in listing] == [str(convo.id)]

        reply = await client.post(
            f"/portal/conversations/{convo.id}/messages",
            data={"body": "Thanks — excited!"},
            headers=auth_headers(contact_user),
        )
        assert reply.status_code == 201, reply.text
        assert reply.json()["sender_kind"] == "client"

        # A thread linked to a DIFFERENT client is invisible here.
        other_client = await make_client(db_session, agency=s["agency"], name="Globex")
        other_contact = await make_user(db_session, email="pat@globex.example")
        from binx_api.modules.client_portal import service as portal_service

        _i, tok = await portal_service.create_client_invitation(
            db_session, s["agency"], other_client, email=other_contact.email, invited_by=s["owner"]
        )
        await portal_service.accept_client_invitation(db_session, tok, accepting_user=other_contact)
        other_convo = await create_conversation(
            db_session,
            s["agency"],
            creator=s["owner"],
            kind="group",
            title="Globex only",
            participant_user_ids=[],
            client_id=other_client.id,
            project_id=None,
            initial_message=None,
        )
        hidden = await client.get(f"/portal/conversations/{other_convo.id}", headers=auth_headers(contact_user))
        assert hidden.status_code == 404

    async def test_contact_sees_participant_avatars(
        self, client, db_session, email_outbox, portal_setup, tmp_path, monkeypatch
    ) -> None:
        monkeypatch.setattr(users_service.settings, "agency_upload_dir", str(tmp_path))
        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey5@northwind.example"
        )
        convo = await create_conversation(
            db_session,
            s["agency"],
            creator=s["owner"],
            kind="group",
            title="Rebrand chat",
            participant_user_ids=[],
            client_id=s["client"].id,
            project_id=None,
            initial_message="Hi!",
        )
        headers = auth_headers(contact_user)
        avatar_url = f"/portal/conversations/{convo.id}/participants/{s['owner'].id}/avatar"

        detail = (await client.get(f"/portal/conversations/{convo.id}", headers=headers)).json()
        owner_row = next(p for p in detail["participants"] if p["user_id"] == str(s["owner"].id))
        assert owner_row["has_avatar"] is False
        assert (await client.get(avatar_url, headers=headers)).status_code == 404

        await client.put("/users/me/avatar", files={"file": PNG}, headers=auth_headers(s["owner"]))

        detail = (await client.get(f"/portal/conversations/{convo.id}", headers=headers)).json()
        owner_row = next(p for p in detail["participants"] if p["user_id"] == str(s["owner"].id))
        assert owner_row["has_avatar"] is True
        assert owner_row["avatar_version"]
        avatar = await client.get(avatar_url, headers=headers)
        assert avatar.status_code == 200
        assert avatar.headers["content-type"] == "image/png"

        # Someone with a photo who is NOT in the conversation can't be fetched.
        outsider = await make_user(db_session, email="outsider@example.com")
        await client.put("/users/me/avatar", files={"file": PNG}, headers=auth_headers(outsider))
        blocked = await client.get(
            f"/portal/conversations/{convo.id}/participants/{outsider.id}/avatar", headers=headers
        )
        assert blocked.status_code == 404


async def _create_and_send_proposal(client, agency_id, client_id, owner, *, title="Brand refresh") -> dict:
    create = await client.post(
        f"/agencies/{agency_id}/proposals",
        json={
            "client_id": str(client_id),
            "title": title,
            "recipient_email": "casey@northwind.example",
            "currency": "USD",
            "tax_rate_percent": "0",
            "line_items": [{"description": "Brand strategy", "quantity": "1", "unit_price_cents": 500000}],
        },
        headers=auth_headers(owner),
    )
    assert create.status_code == 201, create.text
    proposal = create.json()

    send = await client.post(
        f"/agencies/{agency_id}/proposals/{proposal['id']}/send", json={}, headers=auth_headers(owner)
    )
    assert send.status_code == 200, send.text
    return send.json()


class TestPortalProposals:
    async def test_list_and_read_are_scoped_and_exclude_drafts(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey5@northwind.example"
        )
        sent = await _create_and_send_proposal(client, s["agency"].id, s["client"].id, s["owner"])

        # A draft (never sent) must not appear.
        draft = await client.post(
            f"/agencies/{s['agency'].id}/proposals",
            json={
                "client_id": str(s["client"].id),
                "title": "Still drafting",
                "currency": "USD",
                "tax_rate_percent": "0",
                "line_items": [],
            },
            headers=auth_headers(s["owner"]),
        )
        assert draft.status_code == 201, draft.text

        # A proposal for a different client must not appear either.
        other_client = await make_client(db_session, agency=s["agency"], name="Globex")
        await _create_and_send_proposal(client, s["agency"].id, other_client.id, s["owner"], title="Globex proposal")

        listing = (await client.get("/portal/proposals", headers=auth_headers(contact_user))).json()
        assert [p["title"] for p in listing] == ["Brand refresh"]
        assert listing[0]["client_id"] == str(s["client"].id)

        detail = await client.get(f"/portal/proposals/{sent['id']}", headers=auth_headers(contact_user))
        assert detail.status_code == 200, detail.text
        assert detail.json()["line_items"][0]["description"] == "Brand strategy"

        hidden = await client.get(f"/portal/proposals/{draft.json()['id']}", headers=auth_headers(contact_user))
        assert hidden.status_code == 404

    async def test_sign_uses_the_signed_in_contacts_own_identity(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey6@northwind.example"
        )
        sent = await _create_and_send_proposal(client, s["agency"].id, s["client"].id, s["owner"])

        signed = await client.post(
            f"/portal/proposals/{sent['id']}/sign",
            json={"consent": True, "document_hash": sent["document_hash"]},
            headers=auth_headers(contact_user),
        )
        assert signed.status_code == 200, signed.text
        body = signed.json()
        assert body["status"] == "signed"
        assert body["signature"]["signer_name"] == contact_user.full_name
        assert body["signature"]["signer_email"] == contact_user.email

    async def test_decline_with_a_reason(self, client, db_session, email_outbox, portal_setup) -> None:
        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey7@northwind.example"
        )
        sent = await _create_and_send_proposal(client, s["agency"].id, s["client"].id, s["owner"])

        declined = await client.post(
            f"/portal/proposals/{sent['id']}/decline",
            json={"reason": "Going with another agency"},
            headers=auth_headers(contact_user),
        )
        assert declined.status_code == 200, declined.text
        assert declined.json()["status"] == "declined"
        assert declined.json()["decline_reason"] == "Going with another agency"


class TestPortalContactCannotBecomeStaff:
    # A client-portal contact must never be able to acquire staff access —
    # see agencies/service.py::_check_not_a_portal_contact. This is the real,
    # server-enforced guard; onboarding/layout.tsx's redirect is just the UX
    # nicety that keeps them from seeing the form in the first place.
    async def test_an_accepted_client_contact_cannot_create_an_agency(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        s = portal_setup
        contact_user, _ctx = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey3@northwind.example"
        )

        response = await client.post("/agencies", json={"name": "Sneaky Agency"}, headers=auth_headers(contact_user))
        assert response.status_code == 403


class TestPortalTeam:
    async def test_lists_only_people_on_the_clients_projects(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        from binx_api.modules.projects.models import ProjectMember
        from tests.factories import add_agency_member

        s = portal_setup
        dev = await make_user(db_session, full_name="Devon Dev", email="devon@agency.example")
        await add_agency_member(db_session, agency=s["agency"], user=dev)
        second = await make_project(
            db_session, agency=s["agency"], created_by=s["owner"], client=s["client"], name="Website"
        )
        db_session.add(ProjectMember(project_id=second.id, user_id=dev.id))

        # Someone who only works on another client's project must not appear.
        other_client = await make_client(db_session, agency=s["agency"], name="Globex")
        outsider = await make_user(db_session, full_name="Uma Unrelated", email="uma@agency.example")
        await add_agency_member(db_session, agency=s["agency"], user=outsider)
        secret = await make_project(
            db_session, agency=s["agency"], created_by=outsider, client=other_client, name="Secret"
        )
        await db_session.commit()
        assert secret.id

        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey-team@northwind.example"
        )

        resp = await client.get("/portal/team", headers=auth_headers(contact_user))
        assert resp.status_code == 200, resp.text
        team = resp.json()

        # One entry per person, alphabetical, with every project they're on.
        assert [m["full_name"] for m in team] == ["Devon Dev", "Olivia Owner"]
        assert [p["name"] for p in team[0]["projects"]] == ["Website"]
        assert [p["name"] for p in team[1]["projects"]] == ["Rebrand", "Website"]
        assert team[1]["email"] == "olivia@agency.example"
        # Phone sharing is opt-in.
        assert team[1]["phone"] is None

    async def test_contact_details_follow_the_members_privacy_settings(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        s = portal_setup
        owner_headers = auth_headers(s["owner"])
        s["owner"].phone_number = "+1 555 0100"
        await db_session.commit()
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey-priv@northwind.example"
        )
        headers = auth_headers(contact_user)

        privacy = {
            "profile_visibility": "team",
            "show_email_to_team": False,
            "show_phone_to_team": True,
            "activity_status_visible": True,
            "analytics_opt_out": False,
        }
        saved = await client.put("/users/me/privacy-settings", json=privacy, headers=owner_headers)
        assert saved.status_code == 200, saved.text

        owner_row = (await client.get("/portal/team", headers=headers)).json()[0]
        assert owner_row["email"] is None
        assert owner_row["phone"] == "+1 555 0100"

        await client.put(
            "/users/me/privacy-settings", json={**privacy, "profile_visibility": "private"}, headers=owner_headers
        )
        owner_row = (await client.get("/portal/team", headers=headers)).json()[0]
        assert owner_row["phone"] is None

    async def test_avatars_are_limited_to_the_clients_team(
        self, client, db_session, email_outbox, portal_setup
    ) -> None:
        from tests.factories import add_agency_member

        s = portal_setup
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, s["client"].id, s["owner"], "casey-pic@northwind.example"
        )
        headers = auth_headers(contact_user)
        avatar_url = f"/portal/team/{s['owner'].id}/avatar"

        assert (await client.get("/portal/team", headers=headers)).json()[0]["has_avatar"] is False
        assert (await client.get(avatar_url, headers=headers)).status_code == 404

        await client.put("/users/me/avatar", files={"file": PNG}, headers=auth_headers(s["owner"]))
        owner_row = (await client.get("/portal/team", headers=headers)).json()[0]
        assert owner_row["has_avatar"] is True
        assert owner_row["avatar_version"]
        avatar = await client.get(avatar_url, headers=headers)
        assert avatar.status_code == 200
        assert avatar.headers["content-type"] == "image/png"

        # A teammate at the agency who isn't on any of this client's projects.
        outsider = await make_user(db_session, email="no-project@agency.example")
        await add_agency_member(db_session, agency=s["agency"], user=outsider)
        await client.put("/users/me/avatar", files={"file": PNG}, headers=auth_headers(outsider))
        assert (await client.get(f"/portal/team/{outsider.id}/avatar", headers=headers)).status_code == 404

    async def test_a_non_contact_account_is_forbidden(self, client, db_session, portal_setup) -> None:
        stranger = await make_user(db_session, email="team-stranger@example.com")
        assert (await client.get("/portal/team", headers=auth_headers(stranger))).status_code == 403


class TestAccessEnded:
    """Someone who loses their portal gets told so (410), instead of being
    taken for a new agency owner (403 leads to staff onboarding)."""

    async def _removed(self, client, db_session, email_outbox, s, *, delete_client: bool = False):
        # A client of their own: one with projects or invoices can't be deleted.
        theirs = await make_client(db_session, agency=s["agency"], name="Casey's Bakery")
        contact_user, _ = await _invite_and_accept(
            client, db_session, email_outbox, s["agency"].id, theirs.id, s["owner"], "casey@northwind.example"
        )
        url = f"/agencies/{s['agency'].id}/clients/{theirs.id}"
        if not delete_client:
            contacts = (await client.get(f"{url}/contacts", headers=auth_headers(s["owner"]))).json()
            url = f"{url}/contacts/{contacts[0]['id']}"
        gone = await client.delete(url, headers=auth_headers(s["owner"]))
        assert gone.status_code == 204, gone.text
        return contact_user

    @pytest.mark.parametrize("delete_client", [False, True], ids=["contact removed", "client deleted"])
    async def test_they_get_a_410(self, client, db_session, email_outbox, portal_setup, delete_client) -> None:
        user = await self._removed(client, db_session, email_outbox, portal_setup, delete_client=delete_client)
        for path in ("/portal/context", "/portal/invoices"):
            assert (await client.get(path, headers=auth_headers(user))).status_code == 410

    async def test_they_can_still_open_their_own_agency(self, client, db_session, email_outbox, portal_setup) -> None:
        user = await self._removed(client, db_session, email_outbox, portal_setup)
        created = await client.post("/agencies", json={"name": "Casey & Co"}, headers=auth_headers(user))
        assert created.status_code == 201, created.text
        # Staff now, so a stray visit to /portal is an ordinary "not a client".
        assert (await client.get("/portal/context", headers=auth_headers(user))).status_code == 403

    async def test_someone_never_invited_still_gets_a_403(self, client, db_session) -> None:
        stranger = await make_user(db_session)
        assert (await client.get("/portal/context", headers=auth_headers(stranger))).status_code == 403
