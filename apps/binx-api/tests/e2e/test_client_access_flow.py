"""End-to-end: staff ask a client for access to their accounts, the client
shares each one from the portal, staff confirm it or send it back, and it's
taken back when the work ends."""

from __future__ import annotations

import pytest
from sqlalchemy import select

from binx_api.modules.client_access.platforms import PLATFORMS
from binx_api.modules.client_portal.dependencies import PREVIEW_HEADER
from binx_api.modules.notifications.models import Notification
from tests.conftest import auth_headers
from tests.factories import add_agency_member, make_agency, make_client, make_client_contact, make_project, make_user

pytestmark = pytest.mark.e2e


@pytest.fixture
async def ctx(db_session):
    owner = await make_user(db_session, full_name="Olivia Owner", email="olivia@agency.example")
    agency = await make_agency(db_session, owner=owner, name="Pixel Forge")
    member = await make_user(db_session, full_name="Morgan Member", email="morgan@agency.example")
    await add_agency_member(db_session, agency=agency, user=member, role="member")
    customer = await make_client(db_session, agency=agency, name="Northwind")
    contact = await make_user(db_session, full_name="Casey Client", email="casey@northwind.example")
    await make_client_contact(db_session, agency=agency, client=customer, user=contact, is_primary=True)
    return {
        "owner": owner,
        "member": member,
        "agency": agency,
        "customer": customer,
        "contact": contact,
        "base": f"/agencies/{agency.id}/clients/{customer.id}/access",
    }


GOOGLE_ADS = {"platform": "google_ads", "grant_to": "ads@pixelforge.example"}
WORDPRESS = {"platform": "wordpress", "grant_to": "web@pixelforge.example", "note": "Administrator, please"}


async def _request(client, ctx, *items, by="member"):
    resp = await client.post(ctx["base"], json={"items": list(items)}, headers=auth_headers(ctx[by]))
    assert resp.status_code == 201, resp.text
    return {item["name"]: item["id"] for item in resp.json()}


async def _notified(db_session, user) -> list[str]:
    rows = await db_session.execute(
        select(Notification.title).where(Notification.user_id == user.id).order_by(Notification.created_at)
    )
    return list(rows.scalars().all())


def test_every_platform_tells_the_client_what_to_do() -> None:
    for platform in PLATFORMS.values():
        assert platform.steps and platform.removal_steps, platform.key
        assert platform.grant_label and platform.grant_help, platform.key


async def test_ask_share_confirm_and_take_back(client, db_session, email_outbox, ctx) -> None:
    staff, contact = auth_headers(ctx["member"]), auth_headers(ctx["contact"])
    ids = await _request(client, ctx, GOOGLE_ADS, WORDPRESS)

    # One email for the whole request, to the client's contact.
    assert [mail.to for mail in email_outbox] == ["casey@northwind.example"]
    assert "Google Ads and WordPress" in email_outbox[0].body
    assert "/portal/access" in email_outbox[0].body

    portal = {item["name"]: item for item in (await client.get("/portal/access", headers=contact)).json()}
    assert portal["WordPress"]["grant_to"] == "web@pixelforge.example"
    assert portal["WordPress"]["note"] == "Administrator, please"
    assert portal["WordPress"]["steps"]

    shared = await client.post(f"/portal/access/{ids['WordPress']}/shared", headers=contact)
    assert shared.status_code == 200, shared.text
    # The person who asked hears about it; the owner isn't bothered.
    assert await _notified(db_session, ctx["member"]) == ["Casey Client shared WordPress with you"]
    assert await _notified(db_session, ctx["owner"]) == []
    again = await client.post(f"/portal/access/{ids['WordPress']}/shared", headers=contact)
    assert again.status_code == 409

    confirmed = await client.post(f"{ctx['base']}/{ids['WordPress']}/confirm", headers=staff)
    item = next(i for i in confirmed.json() if i["name"] == "WordPress")
    assert (item["status"], item["shared_by_name"], item["confirmed_by_name"]) == (
        "confirmed",
        "Casey Client",
        "Morgan Member",
    )

    # Live access can't quietly drop off the list.
    assert (await client.delete(f"{ctx['base']}/{ids['WordPress']}", headers=staff)).status_code == 409

    asked = await client.post(f"{ctx['base']}/request-removal", json={"item_ids": [ids["WordPress"]]}, headers=staff)
    assert asked.status_code == 200, asked.text
    assert "no longer needs access to WordPress" in email_outbox[-1].body

    removed = await client.post(f"/portal/access/{ids['WordPress']}/removed", headers=contact)
    item = next(i for i in removed.json() if i["name"] == "WordPress")
    assert item["status"] == "removed" and item["removed_at"]
    assert (await _notified(db_session, ctx["member"]))[-1] == "Casey Client removed your access to WordPress"
    left = await client.delete(f"{ctx['base']}/{ids['WordPress']}", headers=staff)
    assert [i["name"] for i in left.json()] == ["Google Ads"]


async def test_send_back_says_why_and_the_client_tries_again(client, email_outbox, ctx) -> None:
    staff, contact = auth_headers(ctx["member"]), auth_headers(ctx["contact"])
    item_id = (await _request(client, ctx, GOOGLE_ADS))["Google Ads"]
    url = f"{ctx['base']}/{item_id}/send-back"
    note = {"note": "The invitation has expired."}
    assert (await client.post(url, json=note, headers=staff)).status_code == 409  # nothing shared yet

    await client.post(f"/portal/access/{item_id}/shared", headers=contact)
    assert (await client.post(url, json={"note": "  "}, headers=staff)).status_code == 422
    assert (await client.post(url, json=note, headers=staff)).status_code == 200
    assert "The invitation has expired." in email_outbox[-1].body
    [item] = (await client.get("/portal/access", headers=contact)).json()
    assert (item["status"], item["sent_back_note"], item["shared_at"]) == ("requested", note["note"], None)

    [item] = (await client.post(f"/portal/access/{item_id}/shared", headers=contact)).json()
    assert (item["status"], item["sent_back_note"]) == ("shared", None)


async def test_what_can_be_asked_for(client, ctx) -> None:
    staff = auth_headers(ctx["member"])

    async def ask(*items):
        return await client.post(ctx["base"], json={"items": list(items)}, headers=staff)

    assert (await ask({"platform": "myspace", "grant_to": "a@b.example"})).status_code == 400
    assert (await ask({"platform": "other", "grant_to": "a@b.example"})).status_code == 400  # unnamed
    assert (await ask({**GOOGLE_ADS, "grant_to": " "})).status_code == 422
    # All or nothing: the duplicate stops the whole request.
    assert (await ask(WORDPRESS, GOOGLE_ADS, GOOGLE_ADS)).status_code == 409
    assert (await client.get(ctx["base"], headers=staff)).json() == []

    await _request(client, ctx, GOOGLE_ADS)
    assert (await ask(GOOGLE_ADS)).status_code == 409
    # A second account on the same platform is fine.
    assert (await ask({**GOOGLE_ADS, "account": "Northwind Labs"})).status_code == 201


async def test_details_can_change_until_the_client_has_used_them(client, ctx) -> None:
    staff = auth_headers(ctx["member"])
    item_id = (await _request(client, ctx, GOOGLE_ADS))["Google Ads"]
    change = {"grant_to": "new@pixelforge.example", "account": "", "note": "Standard access"}
    [item] = (await client.patch(f"{ctx['base']}/{item_id}", json=change, headers=staff)).json()
    assert (item["grant_to"], item["account"], item["note"]) == ("new@pixelforge.example", None, "Standard access")

    # And it's filled in next time.
    platforms = (await client.get(f"/agencies/{ctx['agency'].id}/access-platforms", headers=staff)).json()
    last = {p["key"]: p["last_grant_to"] for p in platforms}
    assert (last["google_ads"], last["meta"]) == ("new@pixelforge.example", None)

    await client.post(f"/portal/access/{item_id}/shared", headers=auth_headers(ctx["contact"]))
    assert (await client.patch(f"{ctx['base']}/{item_id}", json=change, headers=staff)).status_code == 409


async def test_reminder_covers_only_what_is_waiting(client, email_outbox, ctx) -> None:
    staff, contact = auth_headers(ctx["member"]), auth_headers(ctx["contact"])
    ids = await _request(client, ctx, GOOGLE_ADS, WORDPRESS)
    await client.post(f"/portal/access/{ids['WordPress']}/shared", headers=contact)
    reminded = {i["name"]: i for i in (await client.post(f"{ctx['base']}/remind", headers=staff)).json()}
    assert "Google Ads" in email_outbox[-1].body and "WordPress" not in email_outbox[-1].body
    assert reminded["Google Ads"]["last_reminded_at"] and not reminded["WordPress"]["last_reminded_at"]

    await client.post(f"/portal/access/{ids['Google Ads']}/shared", headers=contact)
    assert (await client.post(f"{ctx['base']}/remind", headers=staff)).status_code == 409


async def test_client_without_a_portal_contact(client, db_session, email_outbox, ctx) -> None:
    """The list can be set up before anyone is invited."""
    staff = auth_headers(ctx["owner"])
    newcomer = await make_client(db_session, agency=ctx["agency"], name="Newcomer")
    base = f"/agencies/{ctx['agency'].id}/clients/{newcomer.id}/access"
    [item] = (await client.post(base, json={"items": [GOOGLE_ADS]}, headers=staff)).json()
    assert email_outbox == []
    assert (await client.post(f"{base}/remind", headers=staff)).status_code == 409

    await client.post(f"{base}/{item['id']}/confirm", headers=staff)
    removal = await client.post(f"{base}/request-removal", json={"item_ids": [item["id"]]}, headers=staff)
    assert removal.status_code == 409
    [item] = (await client.post(f"{base}/{item['id']}/removed", headers=staff)).json()
    assert item["status"] == "removed"


async def test_nobody_else_gets_in(client, db_session, ctx) -> None:
    item_id = (await _request(client, ctx, GOOGLE_ADS))["Google Ads"]
    rival = await make_user(db_session, email="rival@other.example")
    other_agency = await make_agency(db_session, owner=rival, name="Other Agency")
    other_client = await make_client(db_session, agency=other_agency, name="Other Client")
    other_contact = await make_user(db_session, email="contact@other.example")
    await make_client_contact(db_session, agency=other_agency, client=other_client, user=other_contact)

    assert (await client.get(ctx["base"], headers=auth_headers(rival))).status_code in (403, 404)
    # Through their own agency, with our client's or item's id.
    sneaky = f"/agencies/{other_agency.id}/clients"
    assert (await client.get(f"{sneaky}/{ctx['customer'].id}/access", headers=auth_headers(rival))).status_code == 404
    stolen = await client.post(f"{sneaky}/{other_client.id}/access/{item_id}/confirm", headers=auth_headers(rival))
    assert stolen.status_code == 404
    removal = await client.post(
        f"{sneaky}/{other_client.id}/access/request-removal", json={"item_ids": [item_id]}, headers=auth_headers(rival)
    )
    assert removal.status_code == 404

    assert (await client.get("/portal/access", headers=auth_headers(other_contact))).json() == []
    assert (
        await client.post(f"/portal/access/{item_id}/shared", headers=auth_headers(other_contact))
    ).status_code == 404
    # A contact can't use the staff side, and a staff preview can't act as the client.
    assert (await client.get(ctx["base"], headers=auth_headers(ctx["contact"]))).status_code in (403, 404)
    preview = {**auth_headers(ctx["owner"]), PREVIEW_HEADER: str(ctx["customer"].id)}
    assert len((await client.get("/portal/access", headers=preview)).json()) == 1
    assert (await client.post(f"/portal/access/{item_id}/shared", headers=preview)).status_code == 403


async def test_staff_are_told_when_the_last_project_ends(client, db_session, ctx) -> None:
    staff = auth_headers(ctx["owner"])
    first = await make_project(db_session, agency=ctx["agency"], created_by=ctx["owner"], client=ctx["customer"])
    second = await make_project(db_session, agency=ctx["agency"], created_by=ctx["owner"], client=ctx["customer"])
    item_id = (await _request(client, ctx, GOOGLE_ADS))["Google Ads"]

    async def close(project, status):
        resp = await client.patch(
            f"/agencies/{ctx['agency'].id}/projects/{project.id}",
            json={"client_id": str(ctx["customer"].id), "name": project.name, "status": status},
            headers=staff,
        )
        assert resp.status_code == 200, resp.text

    await close(first, "completed")
    await close(second, "completed")
    # Nothing is shared yet, so there's nothing to take back.
    assert await _notified(db_session, ctx["owner"]) == []

    await client.post(f"/portal/access/{item_id}/shared", headers=auth_headers(ctx["contact"]))
    await close(first, "active")
    await close(second, "active")
    await close(first, "completed")
    assert await _notified(db_session, ctx["owner"]) == []  # one is still open
    await close(second, "completed")
    await close(second, "archived")  # already finished: not news
    told = "Northwind still shares 1 account with you"
    # The owner closed it themselves and is still told; so is whoever asked.
    assert await _notified(db_session, ctx["owner"]) == [told]
    assert (await _notified(db_session, ctx["member"]))[-1] == told
