"""The signup funnel: the anonymous view counter, signup attribution, the
admin report, and resend keeping a portal invite."""

from __future__ import annotations

import pytest

from binx_api.modules.users.models import ROLE_ADMIN
from tests.factories import make_agency, make_client, make_project, make_user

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
        "client_approved": 0,
    }
    assert report["sources"][0] == {"source": "linkedin.com", "views": 2, "signups": 1}


async def test_demo_views_are_counted_apart_from_the_steps(client, db_session) -> None:
    admin = await make_user(db_session)
    admin.role = ROLE_ADMIN
    await db_session.commit()
    for step in ("started", "started", "finished"):
        assert (await client.post("/funnel/demo", json={"step": step})).status_code == 204
    assert (await client.post("/funnel/demo", json={"step": "other"})).status_code == 422

    report = (await client.get("/admin/funnel", headers=await _headers(client, admin))).json()
    assert (report["demo_started"], report["demo_finished"]) == (2, 1)
    assert report["steps"][0] == {"key": "signup_viewed", "label": "Opened the signup page", "count": 0}
    assert report["sources"] == []


async def test_a_client_approval_counts_for_the_owner(client, db_session) -> None:
    admin = await make_user(db_session)
    admin.role = ROLE_ADMIN
    owner = await make_user(db_session)
    owner.is_verified = True
    agency = await make_agency(db_session, owner=owner)
    customer = await make_client(db_session, agency=agency)
    project = await make_project(db_session, agency=agency, created_by=owner, client=customer)
    await db_session.commit()
    headers = await _headers(client, owner)
    base = f"/agencies/{agency.id}/projects/{project.id}/canvas/items"
    card = (await client.post(base, json={"type": "note", "x": 0, "y": 0}, headers=headers)).json()
    url = (await client.post(f"{base}/{card['id']}/approval/link", headers=headers)).json()["url"]
    answer = {"name": "Casey", "status": "approved", "cards": [{"id": card["id"], "version_number": 1}]}
    decided = await client.post(f"/approvals/public/{url.split('token=')[1]}/decide", json=answer)
    assert decided.status_code == 200, decided.text

    report = (await client.get("/admin/funnel", headers=await _headers(client, admin))).json()
    assert {step["key"]: step["count"] for step in report["steps"]}["client_approved"] == 1


async def test_report_is_admin_only(client, db_session) -> None:
    user = await make_user(db_session)
    assert (await client.get("/admin/funnel", headers=await _headers(client, user))).status_code == 403


async def test_resend_keeps_the_portal_invite(client, email_outbox) -> None:
    body = {"email": "casey@example.com", "full_name": "Casey", "password": "journey-password-1"}
    await client.post("/auth/signup", json=body)

    await client.post("/auth/resend-verification", json={"email": body["email"], "portal_invite_token": "inv_1"})

    assert "/portal/verify-email?token=" in email_outbox[-1].body
    assert "portal_invite=inv_1" in email_outbox[-1].body
