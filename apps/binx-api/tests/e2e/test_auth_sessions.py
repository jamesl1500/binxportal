"""
End-to-end tests for what happens to an account's *other* sessions and links
when its credentials change, plus the smaller ways people get locked out:
typing their email in a different case, or losing the verification email they
got from a client-portal invite.

Each test stands for a device by the tokens it holds: a refresh token that can
be traded for a new session, and the access token it's using right now.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from binx_api.core.security import create_ws_ticket, hash_token
from binx_api.modules.client_portal.models import ClientInvitation
from binx_api.modules.messaging import realtime
from binx_api.modules.messaging.router import messages_socket
from tests.conftest import DEFAULT_PASSWORD, extract_token
from tests.factories import make_agency, make_client, make_user

pytestmark = pytest.mark.e2e

NEW_PASSWORD = "brand-new-password-9"


async def _sign_in(client, email: str, password: str = DEFAULT_PASSWORD) -> dict[str, str]:
    response = await client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()


async def _can_refresh(client, refresh_token: str) -> bool:
    response = await client.post("/auth/refresh", json={"refresh_token": refresh_token})
    return response.status_code == 200


async def _is_signed_in(client, tokens: dict[str, str]) -> bool:
    me = await client.get("/users/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    return me.status_code == 200


class FakeSocket:
    closed_with: int | None = None
    accepted = False

    async def accept(self) -> None:
        self.accepted = True

    async def send_json(self, data: dict) -> None: ...

    async def close(self, code: int = 1000) -> None:
        self.closed_with = code


class TestLogout:
    async def test_signing_out_kills_that_session_and_no_other(self, client, user) -> None:
        laptop = await _sign_in(client, user.email)
        phone = await _sign_in(client, user.email)

        response = await client.post("/auth/logout", json={"refresh_token": laptop["refresh_token"]})

        assert response.status_code == 200
        assert not await _can_refresh(client, laptop["refresh_token"])
        assert await _can_refresh(client, phone["refresh_token"])

    async def test_an_unknown_token_is_answered_the_same(self, client) -> None:
        response = await client.post("/auth/logout", json={"refresh_token": "never-issued"})
        assert response.status_code == 200

    async def test_it_only_spends_refresh_tokens(self, client, user, email_outbox) -> None:
        await client.post("/auth/forgot-password", json={"email": user.email})
        reset_token = extract_token(email_outbox[0].body)

        await client.post("/auth/logout", json={"refresh_token": reset_token})

        reset = await client.post("/auth/reset-password", json={"token": reset_token, "new_password": NEW_PASSWORD})
        assert reset.status_code == 200


class TestPasswordResetClosesEverythingElse:
    async def test_every_session_is_signed_out(self, client, user, email_outbox) -> None:
        intruder = await _sign_in(client, user.email)
        await client.post("/auth/forgot-password", json={"email": user.email})
        token = extract_token(email_outbox[0].body)

        await client.post("/auth/reset-password", json={"token": token, "new_password": NEW_PASSWORD})

        assert not await _can_refresh(client, intruder["refresh_token"])
        # At once, not when the 30-minute access token runs out.
        assert not await _is_signed_in(client, intruder)
        assert await _is_signed_in(client, await _sign_in(client, user.email, NEW_PASSWORD))

    async def test_open_websockets_are_closed(self, client, user, db_session, email_outbox) -> None:
        other = await make_user(db_session)
        theirs, someone_elses = FakeSocket(), FakeSocket()
        await realtime.manager.connect(user.id, theirs)
        await realtime.manager.connect(other.id, someone_elses)
        ticket = create_ws_ticket(str(user.id), user.session_version)
        await client.post("/auth/forgot-password", json={"email": user.email})
        token = extract_token(email_outbox[0].body)
        await client.post("/auth/reset-password", json={"token": token, "new_password": NEW_PASSWORD})

        assert theirs.closed_with == 1008
        # Nor does a ticket from just before open a new one.
        late = FakeSocket()
        await messages_socket(late, ticket=ticket, db=db_session)
        assert late.closed_with == 1008
        assert late.accepted is False
        assert someone_elses.closed_with is None
        await realtime.manager.disconnect(other.id, someone_elses)

    async def test_older_reset_links_stop_working(self, client, user, email_outbox) -> None:
        await client.post("/auth/forgot-password", json={"email": user.email})
        await client.post("/auth/forgot-password", json={"email": user.email})
        first, second = (extract_token(mail.body) for mail in email_outbox)

        used = await client.post("/auth/reset-password", json={"token": second, "new_password": NEW_PASSWORD})
        assert used.status_code == 200
        stale = await client.post("/auth/reset-password", json={"token": first, "new_password": "someone-elses-pass-1"})
        assert stale.status_code == 400

    async def test_a_pending_email_change_is_dropped(self, auth_client, client, user, email_outbox) -> None:
        # Otherwise whoever had the old password could still move the account
        # to their own address after its owner had reset it.
        await auth_client.post(
            "/auth/change-email", json={"current_password": DEFAULT_PASSWORD, "new_email": "intruder@example.com"}
        )
        change_token = extract_token(email_outbox[0].body)
        await client.post("/auth/forgot-password", json={"email": user.email})
        reset_token = extract_token(email_outbox[1].body)
        await client.post("/auth/reset-password", json={"token": reset_token, "new_password": NEW_PASSWORD})

        response = await client.post("/auth/confirm-email", json={"token": change_token})
        assert response.status_code == 400

    async def test_someone_elses_session_is_untouched(self, client, user, db_session, email_outbox) -> None:
        other = await make_user(
            db_session, email="other@example.com", user_name="other-person", password=DEFAULT_PASSWORD
        )
        session = await _sign_in(client, other.email)
        await client.post("/auth/forgot-password", json={"email": user.email})
        token = extract_token(email_outbox[0].body)
        await client.post("/auth/reset-password", json={"token": token, "new_password": NEW_PASSWORD})

        assert await _can_refresh(client, session["refresh_token"])

    async def test_it_shows_in_the_security_history(self, client, user, email_outbox) -> None:
        await client.post("/auth/forgot-password", json={"email": user.email})
        token = extract_token(email_outbox[0].body)
        await client.post("/auth/reset-password", json={"token": token, "new_password": NEW_PASSWORD})

        session = await _sign_in(client, user.email, NEW_PASSWORD)
        headers = {"Authorization": f"Bearer {session['access_token']}"}
        history = (await client.get("/activity/me", headers=headers)).json()["items"]
        assert "password_reset" in [entry["event_type"] for entry in history]


class TestChangePassword:
    async def test_other_devices_are_signed_out_and_this_one_stays(self, client, user) -> None:
        here = await _sign_in(client, user.email)
        elsewhere = await _sign_in(client, user.email)

        response = await client.patch(
            "/users/me/password",
            json={"current_password": DEFAULT_PASSWORD, "new_password": NEW_PASSWORD},
            headers={"Authorization": f"Bearer {here['access_token']}"},
        )

        assert response.status_code == 200
        assert not await _can_refresh(client, elsewhere["refresh_token"])
        assert not await _is_signed_in(client, elsewhere)
        assert await _is_signed_in(client, response.json())
        assert await _can_refresh(client, response.json()["refresh_token"])

    async def test_a_wrong_current_password_signs_nobody_out(self, client, user) -> None:
        here = await _sign_in(client, user.email)
        response = await client.patch(
            "/users/me/password",
            json={"current_password": "not-it", "new_password": NEW_PASSWORD},
            headers={"Authorization": f"Bearer {here['access_token']}"},
        )
        assert response.status_code == 401
        assert await _can_refresh(client, here["refresh_token"])


class TestEmailCase:
    async def test_sign_in_and_reset_ignore_case(self, client, db_session, email_outbox) -> None:
        await make_user(db_session, email="Casey.Morgan@example.com", user_name="casey-case", password=DEFAULT_PASSWORD)

        assert await _sign_in(client, "casey.morgan@example.com")
        await client.post("/auth/forgot-password", json={"email": "CASEY.MORGAN@example.com"})
        assert [mail.to for mail in email_outbox] == ["Casey.Morgan@example.com"]

    async def test_the_same_address_in_another_case_cannot_sign_up_twice(self, client, db_session) -> None:
        await make_user(db_session, email="taken@example.com", user_name="taken-case")
        response = await client.post(
            "/auth/signup",
            json={"email": "Taken@example.com", "full_name": "Second Person", "password": "journey-password-1"},
        )
        assert response.status_code == 409

    async def test_accounts_that_already_differ_only_by_case_each_still_sign_in(self, client, db_session) -> None:
        # Possible before lookups ignored case; an exact match has to win.
        await make_user(db_session, email="twin@example.com", user_name="twin-one", password=DEFAULT_PASSWORD)
        await make_user(db_session, email="Twin@example.com", user_name="twin-two", password=DEFAULT_PASSWORD)
        for email in ("twin@example.com", "Twin@example.com"):
            tokens = await _sign_in(client, email)
            me = await client.get("/users/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
            assert me.json()["email"] == email


class TestResendVerificationFromThePortal:
    """A client signs up from their invite, loses the verification email, and
    asks for another from the portal's sign-in page, which has no invite in
    its URL. The new link has to bring them back to the portal; without the
    invite they'd verify into "Name your agency"."""

    async def _invited(self, db, email: str, *, expires_in: timedelta = timedelta(days=7)) -> ClientInvitation:
        owner = await make_user(db, email="agency-owner@example.com", user_name="agency-owner")
        agency = await make_agency(db, owner=owner)
        portal_client = await make_client(db, agency=agency)
        invitation = ClientInvitation(
            agency_id=agency.id,
            client_id=portal_client.id,
            email=email,
            invited_by_id=owner.id,
            token_hash=hash_token("the-original-token"),
            status="pending",
            expires_at=datetime.now(UTC) + expires_in,
        )
        db.add(invitation)
        await db.commit()
        return invitation

    async def test_the_link_carries_a_working_invite(self, client, db_session, email_outbox) -> None:
        await self._invited(db_session, "Client@example.com")
        await make_user(db_session, email="client@example.com", user_name="new-client", is_verified=False)

        await client.post("/auth/resend-verification", json={"email": "client@example.com", "portal": True})

        body = email_outbox[-1].body
        assert "/portal/verify-email?" in body
        invite_token = body.split("portal_invite=")[1].split()[0]
        preview = await client.get("/portal/invitations/preview", params={"token": invite_token})
        assert preview.status_code == 200, preview.text

    async def test_an_expired_invite_is_not_revived(self, client, db_session, email_outbox) -> None:
        await self._invited(db_session, "client@example.com", expires_in=timedelta(days=-1))
        await make_user(db_session, email="client@example.com", user_name="new-client", is_verified=False)

        await client.post("/auth/resend-verification", json={"email": "client@example.com", "portal": True})

        assert "portal_invite=" not in email_outbox[-1].body

    async def test_the_staff_sign_in_page_leaves_the_invite_alone(self, client, db_session, email_outbox) -> None:
        invitation = await self._invited(db_session, "client@example.com")
        await make_user(db_session, email="client@example.com", user_name="new-client", is_verified=False)

        await client.post("/auth/resend-verification", json={"email": "client@example.com"})

        assert "/auth/verify-email?" in email_outbox[-1].body
        await db_session.refresh(invitation)
        assert invitation.token_hash == hash_token("the-original-token")
