"""The signup funnel: the anonymous view counter, signup attribution, the
admin report, and resend keeping a portal invite."""

from __future__ import annotations

import pytest

from binx_api.modules.users.models import ROLE_ADMIN
from tests.factories import make_agency, make_client, make_user

pytestmark = pytest.mark.e2e


async def _headers(client, user) -> dict[str, str]:
    login = await client.post("/auth/login", json={"email": user.email, "password": "test-password-123"})
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


async def test_report_counts_views_signups_and_activation(client, db_session, email_outbox) -> None:
    admin = await make_user(db_session)
    admin.role = ROLE_ADMIN
    owner = await make_user(db_session)
    agency = await make_agency(db_session, owner=owner)
    await make_client(db_session, agency=agency)
    await db_session.commit()

    for source in ("LinkedIn.com", "linkedin.com", None):
        assert (await client.post("/funnel/signup-view", json={"source": source})).status_code == 204
    body = {"email": "new@example.com", "full_name": "New", "password": "journey-password-1"}
    assert (await client.post("/auth/signup", json={**body, "signup_source": "linkedin.com"})).status_code == 201

    report = (await client.get("/admin/funnel", headers=await _headers(client, admin))).json()

    steps = {step["key"]: step["count"] for step in report["steps"]}
    assert steps == {
        "signup_viewed": 3,
        "signed_up": 2,  # the owner and the new account, not the admin
        "verified": 1,
        "agency_created": 1,
        "client_added": 1,
        "client_invited": 0,
    }
    assert report["sources"][0] == {"source": "linkedin.com", "views": 2, "signups": 1}


async def test_report_is_admin_only(client, db_session) -> None:
    user = await make_user(db_session)
    assert (await client.get("/admin/funnel", headers=await _headers(client, user))).status_code == 403


async def test_resend_keeps_the_portal_invite(client, email_outbox) -> None:
    body = {"email": "casey@example.com", "full_name": "Casey", "password": "journey-password-1"}
    await client.post("/auth/signup", json=body)

    await client.post("/auth/resend-verification", json={"email": body["email"], "portal_invite_token": "inv_1"})

    assert "/portal/verify-email?token=" in email_outbox[-1].body
    assert "portal_invite=inv_1" in email_outbox[-1].body
