"""
End-to-end tests for "View portal as client": a staff member of the client's
agency reads `/portal/*` as one of the client's contacts (or as a newly
invited contact) by sending the X-Binx-Portal-Preview header. The preview
must show the contact's own view, refuse every write, and leave no trace the
client or the team would notice (no "viewed" proposal, no read receipts).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from binx_api.modules.client_portal.dependencies import PREVIEW_HEADER, PREVIEW_READ_ONLY_MESSAGE
from binx_api.modules.messaging.models import ConversationParticipant
from binx_api.modules.messaging.service import create_conversation
from binx_api.modules.users import service as users_service
from tests.conftest import auth_headers
from tests.factories import add_agency_member, make_agency, make_client, make_client_contact, make_user

pytestmark = pytest.mark.e2e

NIL = "00000000-0000-0000-0000-000000000000"


@pytest.fixture
async def preview_setup(db_session):
    owner = await make_user(db_session, full_name="Olivia Owner", email="olivia@agency.example")
    agency = await make_agency(db_session, owner=owner, name="Pixel Forge")
    member = await make_user(db_session, full_name="Morgan Member", email="morgan@agency.example")
    await add_agency_member(db_session, agency=agency, user=member, role="member")
    client = await make_client(db_session, agency=agency, name="Northwind Traders")

    dana = await make_user(db_session, full_name="Dana Client", email="dana@northwind.example")
    sam = await make_user(db_session, full_name="Sam Client", email="sam@northwind.example")
    dana_contact = await make_client_contact(db_session, agency=agency, client=client, user=dana)
    sam_contact = await make_client_contact(db_session, agency=agency, client=client, user=sam, is_primary=True)
    return {
        "owner": owner,
        "member": member,
        "agency": agency,
        "client": client,
        "dana": dana,
        "dana_contact": dana_contact,
        "sam": sam,
        "sam_contact": sam_contact,
    }


def _preview(staff, client_id, contact_id=None) -> dict[str, str]:
    value = f"{client_id}:{contact_id}" if contact_id else str(client_id)
    return {**auth_headers(staff), PREVIEW_HEADER: value}


async def _client_thread(db_session, s, title="Rebrand chat"):
    return await create_conversation(
        db_session,
        s["agency"],
        creator=s["owner"],
        kind="group",
        title=title,
        participant_user_ids=[],
        client_id=s["client"].id,
        project_id=None,
        initial_message="Kicking things off.",
    )


async def _send_proposal(client, s) -> dict:
    created = await client.post(
        f"/agencies/{s['agency'].id}/proposals",
        json={
            "client_id": str(s["client"].id),
            "title": "Brand refresh",
            "recipient_email": "dana@northwind.example",
            "currency": "USD",
            "tax_rate_percent": "0",
            "line_items": [{"description": "Brand strategy", "quantity": "1", "unit_price_cents": 500000}],
        },
        headers=auth_headers(s["owner"]),
    )
    assert created.status_code == 201, created.text
    sent = await client.post(
        f"/agencies/{s['agency'].id}/proposals/{created.json()['id']}/send", json={}, headers=auth_headers(s["owner"])
    )
    assert sent.status_code == 200, sent.text
    return sent.json()


class TestPreviewOptions:
    async def test_any_staff_role_lists_contacts_primary_first(self, client, preview_setup) -> None:
        s = preview_setup
        for staff in (s["owner"], s["member"]):
            r = await client.get(f"/portal/preview/clients/{s['client'].id}", headers=auth_headers(staff))
            assert r.status_code == 200, r.text
            body = r.json()
            assert body["client_name"] == "Northwind Traders"
            assert body["default_contact_id"] == str(s["sam_contact"].id)
            assert [c["full_name"] for c in body["contacts"]] == ["Sam Client", "Dana Client"]

    async def test_a_client_without_contacts_defaults_to_a_new_contact(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        empty = await make_client(db_session, agency=s["agency"], name="Globex")
        r = await client.get(f"/portal/preview/clients/{empty.id}", headers=auth_headers(s["member"]))
        assert r.status_code == 200
        assert r.json()["default_contact_id"] is None
        assert r.json()["contacts"] == []

    async def test_outsiders_get_a_404(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        other_owner = await make_user(db_session, email="other@agency.example", user_name="otherowner")
        await make_agency(db_session, owner=other_owner, name="Elsewhere")
        for outsider in (other_owner, s["dana"]):
            r = await client.get(f"/portal/preview/clients/{s['client'].id}", headers=auth_headers(outsider))
            assert r.status_code == 404, outsider.email


class TestPreviewAccess:
    async def test_staff_read_the_context_as_the_chosen_contact(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        # Dana has been through part of the portal onboarding.
        await users_service.update_tutorial_progress(
            db_session, s["dana"], tour_completed=False, dismissed_popups=["portal-welcome", "dashboard-intro"]
        )

        r = await client.get("/portal/context", headers=_preview(s["member"], s["client"].id, s["dana_contact"].id))

        assert r.status_code == 200, r.text
        ctx = r.json()
        assert ctx["client"]["name"] == "Northwind Traders"
        assert ctx["contact"]["full_name"] == "Dana Client"
        assert ctx["contact"]["user_id"] == str(s["dana"].id)
        assert ctx["memberships"] == [{"agency": ctx["agency"], "client": ctx["client"]}]
        # Only her portal ids, so the home checklist matches hers.
        assert ctx["preview"] == {
            "contact_id": str(s["dana_contact"].id),
            "staff_name": "Morgan Member",
            "dismissed_popups": ["portal-welcome"],
        }

    async def test_without_a_contact_it_is_a_new_contacts_view(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        r = await client.get("/portal/context", headers=_preview(s["owner"], s["client"].id))
        assert r.status_code == 200, r.text
        ctx = r.json()
        assert ctx["contact"]["id"] == NIL
        assert ctx["contact"]["email"] is None
        assert ctx["contact"]["full_name"] == "Northwind Traders"
        assert ctx["preview"]["contact_id"] is None
        assert ctx["preview"]["dismissed_popups"] == []

    async def test_a_real_contact_has_no_preview_block(self, client, preview_setup) -> None:
        s = preview_setup
        r = await client.get("/portal/context", headers=auth_headers(s["dana"]))
        assert r.status_code == 200
        assert r.json()["preview"] is None

    async def test_the_header_grants_nothing_beyond_staff_membership(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        other_owner = await make_user(db_session, email="other@agency.example", user_name="otherowner")
        other_agency = await make_agency(db_session, owner=other_owner, name="Elsewhere")
        other_client = await make_client(db_session, agency=other_agency, name="Initech")

        cases = [
            # A contact can't use it, even for their own client.
            (s["dana"], s["client"].id, s["dana_contact"].id),
            # Staff of another agency can't reach this client…
            (other_owner, s["client"].id, None),
            # …and this agency's staff can't reach theirs.
            (s["owner"], other_client.id, None),
        ]
        for user, client_id, contact_id in cases:
            for path in ("/portal/context", "/portal/projects", "/portal/conversations"):
                r = await client.get(path, headers=_preview(user, client_id, contact_id))
                assert r.status_code == 404, (user.email, path)

    async def test_a_contact_of_another_client_is_refused(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        globex = await make_client(db_session, agency=s["agency"], name="Globex")
        r = await client.get("/portal/context", headers=_preview(s["owner"], globex.id, s["dana_contact"].id))
        assert r.status_code == 404

    async def test_a_malformed_header_is_a_400(self, client, preview_setup) -> None:
        s = preview_setup
        r = await client.get("/portal/projects", headers={**auth_headers(s["owner"]), PREVIEW_HEADER: "nope"})
        assert r.status_code == 400

    async def test_an_agency_on_its_deletion_hold_is_locked(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        s["agency"].deletion_scheduled_for = datetime.now(UTC) + timedelta(days=30)
        await db_session.commit()
        r = await client.get("/portal/context", headers=_preview(s["owner"], s["client"].id))
        assert r.status_code == 423


class TestPreviewIsReadOnly:
    async def test_writes_are_refused_with_a_friendly_message(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        convo = await _client_thread(db_session, s)
        proposal = await _send_proposal(client, s)
        headers = _preview(s["owner"], s["client"].id, s["dana_contact"].id)

        attempts = [
            client.post(f"/portal/conversations/{convo.id}/messages", data={"body": "hi"}, headers=headers),
            client.post(f"/portal/proposals/{proposal['id']}/decline", json={"reason": "no"}, headers=headers),
            client.post("/portal/meetings", json={}, headers=headers),
        ]
        for attempt in attempts:
            r = await attempt
            assert r.status_code == 403, r.text
            assert r.json()["detail"] == PREVIEW_READ_ONLY_MESSAGE

    async def test_mark_read_is_a_no_op(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        convo = await _client_thread(db_session, s)

        r = await client.post(
            f"/portal/conversations/{convo.id}/read",
            headers=_preview(s["owner"], s["client"].id, s["dana_contact"].id),
        )

        assert r.status_code == 204
        participant = await db_session.scalar(
            select(ConversationParticipant).where(
                ConversationParticipant.conversation_id == convo.id,
                ConversationParticipant.user_id == s["dana"].id,
            )
        )
        await db_session.refresh(participant)
        assert participant.last_read_at is None

    async def test_opening_a_proposal_does_not_mark_it_viewed(self, client, preview_setup) -> None:
        s = preview_setup
        proposal = await _send_proposal(client, s)

        r = await client.get(
            f"/portal/proposals/{proposal['id']}", headers=_preview(s["owner"], s["client"].id, s["dana_contact"].id)
        )
        assert r.status_code == 200, r.text

        staff_view = await client.get(
            f"/agencies/{s['agency'].id}/proposals/{proposal['id']}", headers=auth_headers(s["owner"])
        )
        assert staff_view.json()["status"] == "sent"
        assert staff_view.json()["viewed_at"] is None


class TestPreviewMessages:
    async def test_shows_the_chosen_contacts_own_threads(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        shared = await _client_thread(db_session, s, title="Rebrand chat")
        # Dana leaves one thread; Sam still sees it, she doesn't.
        left = await _client_thread(db_session, s, title="Old thread")
        dana_row = await db_session.scalar(
            select(ConversationParticipant).where(
                ConversationParticipant.conversation_id == left.id,
                ConversationParticipant.user_id == s["dana"].id,
            )
        )
        dana_row.left_at = datetime.now(UTC)
        await db_session.commit()

        as_dana = await client.get(
            "/portal/conversations", headers=_preview(s["owner"], s["client"].id, s["dana_contact"].id)
        )
        as_sam = await client.get(
            "/portal/conversations", headers=_preview(s["owner"], s["client"].id, s["sam_contact"].id)
        )
        assert [c["title"] for c in as_dana.json()] == ["Rebrand chat"]
        assert sorted(c["title"] for c in as_sam.json()) == ["Old thread", "Rebrand chat"]

        messages = await client.get(
            f"/portal/conversations/{shared.id}/messages",
            headers=_preview(s["owner"], s["client"].id, s["dana_contact"].id),
        )
        assert [m["body"] for m in messages.json()] == ["Kicking things off."]

        hidden = await client.get(
            f"/portal/conversations/{left.id}", headers=_preview(s["owner"], s["client"].id, s["dana_contact"].id)
        )
        assert hidden.status_code == 404

    async def test_a_new_contact_sees_every_client_thread(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        convo = await _client_thread(db_session, s)
        # A staff-only thread isn't client-linked, so a client never sees it.
        await create_conversation(
            db_session,
            s["agency"],
            creator=s["owner"],
            kind="group",
            title="Internal",
            participant_user_ids=[s["member"].id],
            client_id=None,
            project_id=None,
            initial_message="Just us.",
        )
        headers = _preview(s["member"], s["client"].id)

        listing = await client.get("/portal/conversations", headers=headers)
        assert listing.status_code == 200, listing.text
        assert [c["title"] for c in listing.json()] == ["Rebrand chat"]
        assert listing.json()[0]["unread_count"] == 0

        detail = await client.get(f"/portal/conversations/{convo.id}", headers=headers)
        assert detail.status_code == 200, detail.text
        assert {p["full_name"] for p in detail.json()["participants"]} >= {"Olivia Owner"}

        messages = await client.get(f"/portal/conversations/{convo.id}/messages", headers=headers)
        assert [m["body"] for m in messages.json()] == ["Kicking things off."]


class TestPreviewIsRecorded:
    async def _portal_previews(self, client, s) -> list[dict]:
        feed = await client.get(
            f"/agencies/{s['agency'].id}/activity", params={"category": "clients"}, headers=auth_headers(s["owner"])
        )
        assert feed.status_code == 200, feed.text
        return [item for item in feed.json()["items"] if item["event_type"] == "portal_previewed"]

    async def test_starting_a_preview_settles_the_contact_and_logs_it(self, client, preview_setup) -> None:
        s = preview_setup
        url = f"/portal/preview/clients/{s['client'].id}/start"

        default = await client.post(url, json={}, headers=auth_headers(s["member"]))
        chosen = await client.post(
            url, json={"contact_id": str(s["dana_contact"].id)}, headers=auth_headers(s["member"])
        )
        fresh = await client.post(url, json={"as_new_contact": True}, headers=auth_headers(s["member"]))
        # Another client's contact isn't this client's: the default instead.
        stray = await client.post(url, json={"contact_id": NIL}, headers=auth_headers(s["member"]))

        assert default.json()["contact_id"] == str(s["sam_contact"].id)
        assert chosen.json()["contact_id"] == str(s["dana_contact"].id)
        assert fresh.json()["contact_id"] is None
        assert stray.json()["contact_id"] == str(s["sam_contact"].id)
        assert [c["full_name"] for c in default.json()["contacts"]] == ["Sam Client", "Dana Client"]

        logged = await self._portal_previews(client, s)
        # Newest first; every member can see them, and each names who and as whom.
        assert [entry["summary"] for entry in logged] == [
            "Morgan Member previewed Northwind Traders's client portal as Sam Client",
            "Morgan Member previewed Northwind Traders's client portal as a newly invited contact",
            "Morgan Member previewed Northwind Traders's client portal as Dana Client",
            "Morgan Member previewed Northwind Traders's client portal as Sam Client",
        ]
        assert logged[0]["actor_name"] == "Morgan Member"
        assert logged[0]["target_name"] == "Northwind Traders"

    async def test_outsiders_can_start_nothing_and_leave_no_entry(self, client, db_session, preview_setup) -> None:
        s = preview_setup
        other_owner = await make_user(db_session, email="other@agency.example", user_name="otherowner")
        await make_agency(db_session, owner=other_owner, name="Elsewhere")
        for outsider in (other_owner, s["dana"]):
            r = await client.post(
                f"/portal/preview/clients/{s['client'].id}/start", json={}, headers=auth_headers(outsider)
            )
            assert r.status_code == 404
        assert await self._portal_previews(client, s) == []

    async def test_reading_the_portal_in_a_preview_logs_nothing_more(self, client, preview_setup) -> None:
        s = preview_setup
        headers = _preview(s["owner"], s["client"].id, s["dana_contact"].id)
        for path in ("/portal/context", "/portal/projects", "/portal/conversations"):
            assert (await client.get(path, headers=headers)).status_code == 200
        assert await self._portal_previews(client, s) == []
