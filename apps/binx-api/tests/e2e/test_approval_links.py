"""Approval links: signing off a canvas card, or a column, without an account."""

from __future__ import annotations

import io
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, update

from binx_api.modules.agencies.models import Agency
from binx_api.modules.boards.models import ApprovalLink
from binx_api.modules.notifications.models import Notification
from tests.conftest import auth_headers
from tests.factories import make_agency, make_client, make_project, make_user

pytestmark = pytest.mark.e2e

_PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
async def studio(client, db_session):
    owner = await make_user(db_session, full_name="Olivia Owner")
    agency = await make_agency(db_session, owner=owner, name="Pixel Forge")
    customer = await make_client(db_session, agency=agency, name="Northwind")
    project = await make_project(db_session, agency=agency, created_by=owner, client=customer, name="Rebrand")
    base = f"/agencies/{agency.id}/projects/{project.id}/canvas"
    headers = auth_headers(owner)

    async def add(**body) -> str:
        created = await client.post(f"{base}/items", json={"x": 0, "y": 0, **body}, headers=headers)
        assert created.status_code == 201, created.text
        return created.json()["id"]

    async def link(item_id: str) -> str:
        made = await client.post(f"{base}/items/{item_id}/approval/link", headers=headers)
        assert made.status_code == 200, made.text
        return made.json()["url"].split("token=")[1]

    async def card(item_id: str) -> dict:
        board = (await client.get(base, headers=headers)).json()
        return next(item for item in board["items"] if item["id"] == item_id)

    return {"owner": owner, "agency": agency, "base": base, "headers": headers, "add": add, "link": link, "card": card}


def _answer(page: dict, *, status: str = "approved", **extra) -> dict:
    cards = [{"id": c["id"], "version_number": c["version_number"]} for c in page["cards"]]
    return {"name": "Casey Client", "status": status, "cards": cards, **extra}


async def test_a_client_approves_a_card_from_the_link(client, db_session, studio) -> None:
    note = await studio["add"](type="note", content={"text": "Direction A"})
    token = await studio["link"](note)  # also sends it for review
    assert (await studio["card"](note))["approval_status"] == "pending"

    page = (await client.get(f"/approvals/public/{token}")).json()
    assert (page["agency_name"], page["project_name"]) == ("Pixel Forge", "Rebrand")
    assert page["requested_by_name"] == "Olivia Owner"
    assert [(c["text"], c["status"]) for c in page["cards"]] == [("Direction A", "pending")]

    decided = await client.post(f"/approvals/public/{token}/decide", json=_answer(page))
    assert decided.status_code == 200, decided.text
    assert decided.json()["cards"][0]["status"] == "approved"

    # Marked as typed by whoever had the link, not a verified account.
    card = await studio["card"](note)
    assert card["approval_decided_by_name"] == "Casey Client (by link)"
    assert card["approved_version_number"] == 1
    told = (await db_session.execute(select(Notification).where(Notification.user_id == studio["owner"].id))).scalars()
    assert [n.title for n in told] == ["Casey Client (by link) approved your card in Rebrand"]

    # Answered once; the second person with the link can't overturn it.
    again = await client.post(f"/approvals/public/{token}/decide", json=_answer(page, status="changes_requested"))
    assert again.status_code == 409


async def test_a_column_can_be_answered_card_by_card(client, studio) -> None:
    column = await studio["add"](type="column", content={"title": "Logo directions"})
    first = await studio["add"](type="note", content={"text": "A"}, parent_id=column)
    second = await studio["add"](type="note", content={"text": "B"}, parent_id=column)
    token = await studio["link"](column)

    page = (await client.get(f"/approvals/public/{token}")).json()
    assert page["title"] == "Logo directions"
    assert [c["text"] for c in page["cards"]] == ["A", "B"]

    one = {**_answer(page), "cards": _answer(page)["cards"][:1]}
    assert (await client.post(f"/approvals/public/{token}/decide", json=one)).status_code == 200
    two = {**_answer(page, status="changes_requested", note="Too playful"), "cards": _answer(page)["cards"][1:]}
    assert (await client.post(f"/approvals/public/{token}/decide", json=two)).status_code == 200
    assert (await studio["card"](first))["approval_status"] == "approved"
    changed = await studio["card"](second)
    assert (changed["approval_status"], changed["approval_note"]) == ("changes_requested", "Too playful")


async def test_a_card_edited_since_cant_be_approved(client, studio) -> None:
    note = await studio["add"](type="note", content={"text": "Old copy"})
    token = await studio["link"](note)
    stale = (await client.get(f"/approvals/public/{token}")).json()

    edited = await client.patch(
        f"{studio['base']}/items/{note}", json={"content": {"text": "Secret new copy"}}, headers=studio["headers"]
    )
    assert edited.status_code == 200
    await studio["link"](note)  # sent again: version 2
    refused = await client.post(f"/approvals/public/{token}/decide", json=_answer(stale))
    assert refused.status_code == 409
    assert (await studio["card"](note))["approval_status"] == "pending"


async def test_a_withdrawn_card_isnt_shown(client, studio) -> None:
    note = await studio["add"](type="note", content={"text": "Not ready"})
    token = await studio["link"](note)
    await client.post(f"{studio['base']}/items/{note}/approval/withdraw", headers=studio["headers"])
    assert (await client.get(f"/approvals/public/{token}")).json()["cards"] == []


async def test_the_link_opens_nothing_else_on_the_board(client, studio) -> None:
    shared = await studio["add"](type="note", content={"text": "Shared"})
    private = await studio["add"](type="note", content={"text": "Internal"})
    await client.post(f"{studio['base']}/items/{private}/approval/request", headers=studio["headers"])
    token = await studio["link"](shared)

    page = await client.get(f"/approvals/public/{token}")
    assert "Internal" not in page.text
    body = _answer({"cards": [{"id": private, "version_number": 1}]})
    assert (await client.post(f"/approvals/public/{token}/decide", json=body)).status_code == 404
    assert (await studio["card"](private))["approval_status"] == "pending"


async def test_images_are_served_only_for_cards_on_the_link(client, studio) -> None:
    images = []
    for name in ("shown.png", "hidden.png"):
        made = await client.post(
            f"{studio['base']}/images",
            files={"file": (name, io.BytesIO(_PNG), "image/png")},
            params={"x": 0, "y": 0},
            headers=studio["headers"],
        )
        images.append(made.json()["id"])
    token = await studio["link"](images[0])
    served = await client.get(f"/approvals/public/{token}/files/{images[0]}")
    assert (served.status_code, served.content) == (200, _PNG)
    assert (await client.get(f"/approvals/public/{token}/files/{images[1]}")).status_code == 404


async def test_links_are_reused_and_can_be_turned_off(client, studio) -> None:
    note = await studio["add"](type="note", content={"text": "A"})
    token = await studio["link"](note)
    assert await studio["link"](note) == token

    off = await client.delete(f"{studio['base']}/items/{note}/approval/link", headers=studio["headers"])
    assert off.status_code == 204
    assert (await client.get(f"/approvals/public/{token}")).status_code == 404
    assert await studio["link"](note) != token


async def test_opening_the_link_again_never_reopens_a_yes(client, studio) -> None:
    note = await studio["add"](type="note", content={"text": "Direction A"})
    token = await studio["link"](note)
    page = (await client.get(f"/approvals/public/{token}")).json()
    await client.post(f"/approvals/public/{token}/decide", json=_answer(page))

    assert await studio["link"](note) == token
    card = await studio["card"](note)
    assert (card["approval_status"], card["approved_version_number"]) == ("approved", 1)


async def test_expired_unknown_and_held_agency_links_are_404(client, db_session, studio) -> None:
    token = await studio["link"](await studio["add"](type="note", content={"text": "A"}))
    assert (await client.get(f"/approvals/public/{uuid.uuid4()}")).status_code == 404

    soon = datetime.now(UTC) + timedelta(days=20)
    await db_session.execute(update(Agency).where(Agency.id == studio["agency"].id).values(deletion_scheduled_for=soon))
    await db_session.commit()
    assert (await client.get(f"/approvals/public/{token}")).status_code == 404
    await db_session.execute(update(Agency).where(Agency.id == studio["agency"].id).values(deletion_scheduled_for=None))
    await db_session.execute(update(ApprovalLink).values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
    await db_session.commit()
    assert (await client.get(f"/approvals/public/{token}")).status_code == 404


async def test_only_the_agency_can_make_links(client, db_session, studio) -> None:
    note = await studio["add"](type="note", content={"text": "A"})
    stranger = auth_headers(await make_user(db_session))
    url = f"{studio['base']}/items/{note}/approval/link"
    assert (await client.post(url)).status_code == 401
    assert (await client.post(url, headers=stranger)).status_code in (403, 404)
    assert (await client.delete(url, headers=stranger)).status_code in (403, 404)


async def test_a_name_is_required(client, studio) -> None:
    token = await studio["link"](await studio["add"](type="note", content={"text": "A"}))
    page = (await client.get(f"/approvals/public/{token}")).json()
    assert (
        await client.post(f"/approvals/public/{token}/decide", json={**_answer(page), "name": "  "})
    ).status_code == 422


async def test_todo_cards_cant_be_shared(client, studio) -> None:
    todo = await studio["add"](type="todo", content={"title": "Launch"})
    made = await client.post(f"{studio['base']}/items/{todo}/approval/link", headers=studio["headers"])
    assert made.status_code == 400
