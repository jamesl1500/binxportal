"""End-to-end tests for ``/agencies/{id}/search`` — who can search, the
instant and interpreted endpoints, and that the interpretation stays off
the agency's AI usage page."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from binx_api.modules.ai import client as ai_client
from binx_api.modules.search import interpret
from tests.conftest import auth_headers
from tests.factories import add_agency_member, make_agency, make_client, make_invoice, make_project, make_user

pytestmark = pytest.mark.e2e


@pytest.fixture(autouse=True)
def _fresh_cache():
    interpret.clear_cache()
    yield
    interpret.clear_cache()


def _reply(data: dict) -> SimpleNamespace:
    usage = SimpleNamespace(
        input_tokens=600, output_tokens=80, cache_creation_input_tokens=0, cache_read_input_tokens=0
    )
    return SimpleNamespace(
        content=[SimpleNamespace(type="text", text=json.dumps(data))],
        usage=usage,
        stop_reason="end_turn",
        model="claude-haiku-5-5",
    )


_EMPTY = {
    "kinds": [],
    "text": "",
    "client": None,
    "person": None,
    "mine": False,
    "overdue": False,
    "task_state": "any",
    "lead_statuses": [],
    "project_statuses": [],
    "invoice_statuses": [],
    "proposal_statuses": [],
    "due_from": None,
    "due_to": None,
    "created_from": None,
    "created_to": None,
    "amount_min": None,
    "amount_max": None,
}


async def test_any_member_can_search_and_outsiders_get_a_404(client, db_session, user) -> None:
    agency = await make_agency(db_session, owner=user)
    teammate = await make_user(db_session)
    await add_agency_member(db_session, agency=agency, user=teammate)
    outsider = await make_user(db_session)
    await make_project(db_session, agency=agency, created_by=user, name="Harbor launch")
    path = f"/agencies/{agency.id}/search"

    resp = await client.get(path, params={"q": "harbor"}, headers=auth_headers(teammate))
    assert resp.status_code == 200
    body = resp.json()
    assert [(hit["kind"], hit["title"]) for hit in body["hits"]] == [("project", "Harbor launch")]
    assert body["can_interpret"] is False

    assert (await client.get(path, params={"q": "harbor"}, headers=auth_headers(outsider))).status_code == 404
    assert (await client.get(path, params={"q": "harbor"})).status_code == 401
    assert (await client.get(f"{path}/interpret", params={"q": "x"}, headers=auth_headers(outsider))).status_code == 404


async def test_a_question_is_answered_from_the_database(client, db_session, user, monkeypatch) -> None:
    agency = await make_agency(db_session, owner=user)
    acme = await make_client(db_session, agency=agency, name="Acme")
    late = await make_invoice(db_session, agency=agency, created_by=user, client=acme)
    paid = await make_invoice(db_session, agency=agency, created_by=user, client=acme)
    late.status, late.due_date = "sent", datetime.now(UTC).date() - timedelta(days=3)
    paid.status, paid.due_date = "paid", datetime.now(UTC).date() - timedelta(days=3)
    await db_session.commit()

    monkeypatch.setattr(ai_client.settings, "anthropic_api_key", "sk-test-fake-key")

    async def _call(**_kwargs):
        return _reply({**_EMPTY, "kinds": ["invoice"], "overdue": True, "client": "acme"})

    monkeypatch.setattr(ai_client, "_call_anthropic", _call)
    base = f"/agencies/{agency.id}/search"
    query = "overdue invoices for acme"

    instant = (await client.get(base, params={"q": query}, headers=auth_headers(user))).json()
    assert instant["can_interpret"] is True

    resp = await client.get(f"{base}/interpret", params={"q": query}, headers=auth_headers(user))
    assert resp.status_code == 200
    body = resp.json()
    assert body["interpreted"] is True
    assert body["summary"] == "Invoices · overdue · Acme"
    assert [hit["id"] for hit in body["hits"]] == [str(late.id)]
    assert body["hits"][0]["url"] == f"/invoices/{late.id}"

    # Nothing about it on the agency's AI usage page.
    usage = (await client.get(f"/agencies/{agency.id}/ai/usage", headers=auth_headers(user))).json()
    assert usage["recent_events"] == []
    assert usage["month_spent_cents"] == 0
    assert usage["today_request_count"] == 0


async def test_interpret_quietly_does_nothing_when_unavailable(client, db_session, user) -> None:
    agency = await make_agency(db_session, owner=user)
    # No API key configured (the test default).
    resp = await client.get(
        f"/agencies/{agency.id}/search/interpret", params={"q": "overdue invoices"}, headers=auth_headers(user)
    )
    assert resp.status_code == 200
    assert resp.json() == {"query": "overdue invoices", "interpreted": False, "summary": None, "hits": []}


async def test_an_overlong_query_is_rejected(client, db_session, user) -> None:
    agency = await make_agency(db_session, owner=user)
    resp = await client.get(f"/agencies/{agency.id}/search", params={"q": "x" * 201}, headers=auth_headers(user))
    assert resp.status_code == 422
