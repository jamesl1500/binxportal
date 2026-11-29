"""Integration tests for global search: ``search/service.py`` (the instant
search and filtered queries) and ``search/interpret.py`` (reading a
question into filters, which Binx pays for).

``ai/client.py::_call_anthropic`` is monkeypatched wherever the
interpretation step runs; nothing here makes a real network call.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import event, select

from binx_api.modules.ai import client as ai_client
from binx_api.modules.ai.models import FEATURE_SEARCH, AiUsageEvent
from binx_api.modules.leads.models import Lead
from binx_api.modules.projects.service import get_project_board
from binx_api.modules.search import interpret
from binx_api.modules.search import service as search
from binx_api.modules.search.service import SearchFilters
from tests.factories import (
    add_agency_member,
    make_agency,
    make_client,
    make_client_contact,
    make_invoice,
    make_project,
    make_task,
    make_user,
)

pytestmark = pytest.mark.integration


@pytest.fixture(autouse=True)
def _fresh_cache():
    interpret.clear_cache()
    yield
    interpret.clear_cache()


@pytest.fixture
async def ctx(db_session):
    owner = await make_user(db_session, full_name="Olivia Owner")
    agency = await make_agency(db_session, owner=owner)
    return agency, owner


def _titles(hits, kind=None):
    return [hit.title for hit in hits if kind is None or hit.kind == kind]


class TestInstantSearch:
    async def test_exact_title_ranks_above_partial_and_body_matches(self, db_session, ctx) -> None:
        agency, owner = ctx
        acme = await make_client(db_session, agency=agency, name="Acme")
        await make_project(db_session, agency=agency, created_by=owner, client=acme, name="Acme rebrand")
        await make_client(db_session, agency=agency, name="Acme Holdings")

        hits = await search.search(db_session, agency.id, owner.id, "acme")

        assert hits[0].kind == "client" and hits[0].title == "Acme"
        assert set(_titles(hits)) == {"Acme", "Acme Holdings", "Acme rebrand"}

    async def test_every_word_must_match_but_can_come_from_related_names(self, db_session, ctx) -> None:
        agency, owner = ctx
        acme = await make_client(db_session, agency=agency, name="Acme")
        globex = await make_client(db_session, agency=agency, name="Globex")
        await make_project(db_session, agency=agency, created_by=owner, client=acme, name="Website redesign")
        await make_project(db_session, agency=agency, created_by=owner, client=globex, name="Website redesign")

        hits = await search.search(db_session, agency.id, owner.id, "acme website")

        projects = [hit for hit in hits if hit.kind == "project"]
        assert [p.subtitle for p in projects] == ["Acme"]

    async def test_a_typo_in_a_title_still_matches(self, db_session, ctx) -> None:
        agency, owner = ctx
        await make_project(db_session, agency=agency, created_by=owner, name="Brand redesign")
        await make_project(db_session, agency=agency, created_by=owner, name="Quarterly report")

        hits = await search.search(db_session, agency.id, owner.id, "redesgin")

        assert _titles(hits, "project") == ["Brand redesign"]

    async def test_never_returns_another_agencys_records(self, db_session, ctx) -> None:
        agency, owner = ctx
        other_owner = await make_user(db_session)
        other = await make_agency(db_session, owner=other_owner, name="Rival Agency")
        await make_client(db_session, agency=other, name="Secret Client")
        await make_project(db_session, agency=other, created_by=other_owner, name="Secret project")

        assert await search.search(db_session, agency.id, owner.id, "secret") == []
        assert len(await search.search(db_session, other.id, other_owner.id, "secret")) >= 2

    async def test_like_wildcards_in_the_query_are_literal(self, db_session, ctx) -> None:
        agency, owner = ctx
        await make_project(db_session, agency=agency, created_by=owner, name="Discount 50% off")
        await make_project(db_session, agency=agency, created_by=owner, name="Discount 500 off")

        assert _titles(await search.search(db_session, agency.id, owner.id, "50%"), "project") == ["Discount 50% off"]
        assert await search.search(db_session, agency.id, owner.id, "%%") == []

    async def test_short_and_blank_queries_find_nothing(self, db_session, ctx) -> None:
        agency, owner = ctx
        await make_client(db_session, agency=agency, name="A Client")
        assert await search.search(db_session, agency.id, owner.id, "a") == []
        assert await search.search(db_session, agency.id, owner.id, "   ") == []

    async def test_finds_each_kind_with_a_link_to_open_it(self, db_session, ctx) -> None:
        agency, owner = ctx
        teammate = await make_user(db_session, full_name="Zelda Planner")
        member = await add_agency_member(db_session, agency=agency, user=teammate)
        client = await make_client(db_session, agency=agency, name="Zeta Foods")
        project = await make_project(db_session, agency=agency, created_by=owner, client=client, name="Zeta launch")
        task = await make_task(db_session, project=project, title="Zeta press kit")
        invoice = await make_invoice(db_session, agency=agency, created_by=owner, client=client)
        lead = Lead(agency_id=agency.id, name="Zeta Labs", status="new", source="manual")
        db_session.add(lead)
        await db_session.commit()

        hits = {(hit.kind, hit.title): hit for hit in await search.search(db_session, agency.id, owner.id, "zeta")}

        assert hits[("client", "Zeta Foods")].url == f"/clients/{client.id}"
        assert hits[("project", "Zeta launch")].url == f"/projects/{project.id}"
        assert hits[("task", "Zeta press kit")].url == f"/projects/{project.id}/board?task={task.id}"
        assert hits[("lead", "Zeta Labs")].url == f"/leads/{lead.id}"
        # The invoice matches through its client's name.
        assert hits[("invoice", invoice.number)].url == f"/invoices/{invoice.id}"
        assert hits[("invoice", invoice.number)].amount_cents == invoice.total_cents

        teammate_hits = await search.search(db_session, agency.id, owner.id, "zelda")
        assert [(hit.kind, hit.url) for hit in teammate_hits] == [("member", f"/team/{member.id}")]

    async def test_a_client_is_found_by_its_portal_contacts_name(self, db_session, ctx) -> None:
        agency, owner = ctx
        contact = await make_user(db_session, full_name="Priya Ramanathan", email="priya@northwind.example")
        client = await make_client(db_session, agency=agency, name="Northwind")
        await make_client_contact(db_session, agency=agency, client=client, user=contact)

        hits = await search.search(db_session, agency.id, owner.id, "ramanathan")

        assert [(hit.kind, hit.title) for hit in hits] == [("client", "Northwind")]

    async def test_finds_an_invoice_by_its_number(self, db_session, ctx) -> None:
        agency, owner = ctx
        invoice = await make_invoice(db_session, agency=agency, created_by=owner)

        hits = await search.search(db_session, agency.id, owner.id, invoice.number.lower())

        assert hits[0].kind == "invoice" and hits[0].id == invoice.id

    async def test_a_finished_task_is_marked_done_and_ranks_below_an_open_one(self, db_session, ctx) -> None:
        agency, owner = ctx
        project = await make_project(db_session, agency=agency, created_by=owner, name="Launch")
        board = await get_project_board(db_session, project.id)
        done_list = board[-1][0]
        await make_task(db_session, project=project, task_list=done_list, title="Write copy")
        await make_task(db_session, project=project, title="Write copy")

        hits = await search.search(db_session, agency.id, owner.id, "write copy")
        tasks = [hit for hit in hits if hit.kind == "task"]

        assert [task.status for task in tasks] == ["open", "done"]

    async def test_is_one_query_however_many_kinds(self, db_session, engine, ctx) -> None:
        agency, owner = ctx
        statements: list[str] = []

        def _count(_conn, _cursor, statement, *_args):
            statements.append(statement)

        event.listen(engine.sync_engine, "before_cursor_execute", _count)
        try:
            await search.search(db_session, agency.id, owner.id, "anything")
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", _count)
        assert len(statements) == 1


class TestFilteredSearch:
    async def test_overdue_invoices_for_a_client(self, db_session, ctx) -> None:
        agency, owner = ctx
        today = datetime.now(UTC).date()
        acme = await make_client(db_session, agency=agency, name="Acme")
        globex = await make_client(db_session, agency=agency, name="Globex")
        late = await make_invoice(db_session, agency=agency, created_by=owner, client=acme)
        on_time = await make_invoice(db_session, agency=agency, created_by=owner, client=acme)
        draft = await make_invoice(db_session, agency=agency, created_by=owner, client=acme)
        other = await make_invoice(db_session, agency=agency, created_by=owner, client=globex)
        for invoice, status, due in (
            (late, "sent", today - timedelta(days=5)),
            (on_time, "sent", today + timedelta(days=5)),
            (draft, "draft", today - timedelta(days=5)),
            (other, "sent", today - timedelta(days=5)),
        ):
            invoice.status, invoice.due_date = status, due
        await db_session.commit()

        hits = await search.search_filtered(
            db_session, agency.id, owner.id, SearchFilters(kinds=["invoice"], overdue=True, client="acme")
        )

        assert [hit.id for hit in hits] == [late.id]

    async def test_my_open_tasks_due_this_week(self, db_session, ctx) -> None:
        agency, owner = ctx
        teammate = await make_user(db_session, full_name="Sam Teammate")
        await add_agency_member(db_session, agency=agency, user=teammate)
        project = await make_project(db_session, agency=agency, created_by=owner, name="Launch")
        today = datetime.now(UTC).date()
        mine = await make_task(db_session, project=project, title="Mine this week")
        later = await make_task(db_session, project=project, title="Mine next month")
        theirs = await make_task(db_session, project=project, title="Theirs this week")
        for task, assignee, due in (
            (mine, owner, today + timedelta(days=1)),
            (later, owner, today + timedelta(days=40)),
            (theirs, teammate, today + timedelta(days=1)),
        ):
            task.assignee_id, task.due_date = assignee.id, due
        await db_session.commit()

        week = today + timedelta(days=7)
        filters = SearchFilters(kinds=["task"], mine=True, task_state="open", due_from=today, due_to=week)
        hits = await search.search_filtered(db_session, agency.id, owner.id, filters)
        assert _titles(hits) == ["Mine this week"]

        by_person = await search.search_filtered(
            db_session, agency.id, owner.id, SearchFilters(kinds=["task"], person="sam")
        )
        assert _titles(by_person) == ["Theirs this week"]

    async def test_a_filter_leaves_out_kinds_it_cant_apply_to(self, db_session, ctx) -> None:
        agency, owner = ctx
        filters = SearchFilters(overdue=True)
        assert set(search.kinds_for(filters)) == {"task", "invoice", "project"}
        # Asked for a kind the filter can't apply to: it's kept, the filter ignored for it.
        assert search.kinds_for(SearchFilters(kinds=["proposal"], overdue=True)) == ["proposal"]

    async def test_lead_statuses_and_amounts(self, db_session, ctx) -> None:
        agency, owner = ctx
        for name, status, value in (
            ("Big new", "new", 900_000),
            ("Small new", "new", 50_000),
            ("Big won", "won", 900_000),
        ):
            db_session.add(
                Lead(agency_id=agency.id, name=name, status=status, source="manual", estimated_value_cents=value)
            )
        await db_session.commit()

        hits = await search.search_filtered(
            db_session, agency.id, owner.id, SearchFilters(lead_statuses=["new"], amount_min_cents=500_000)
        )

        assert _titles(hits) == ["Big new"]


def _usage() -> SimpleNamespace:
    return SimpleNamespace(input_tokens=600, output_tokens=80, cache_creation_input_tokens=0, cache_read_input_tokens=0)


def _reply(data: dict) -> SimpleNamespace:
    return SimpleNamespace(
        content=[SimpleNamespace(type="text", text=json.dumps(data))],
        usage=_usage(),
        stop_reason="end_turn",
        model="claude-haiku-5-5",
    )


def _filters(**overrides) -> dict:
    data = {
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
    data.update(overrides)
    return data


def _configure(monkeypatch: pytest.MonkeyPatch, *replies) -> list[dict]:
    monkeypatch.setattr(ai_client.settings, "anthropic_api_key", "sk-test-fake-key")
    calls: list[dict] = []
    remaining = list(replies)

    async def _call(**kwargs):
        calls.append(kwargs)
        assert remaining, "ran out of scripted responses"
        return remaining.pop(0)

    monkeypatch.setattr(ai_client, "_call_anthropic", _call)
    return calls


class TestShouldInterpret:
    @pytest.mark.parametrize("query", ["acme", "website redesign", "zeta foods", "inv-0042"])
    def test_a_plain_name_is_left_to_the_instant_search(self, query: str) -> None:
        assert not interpret.should_interpret(query)

    @pytest.mark.parametrize(
        "query",
        ["overdue invoices", "my tasks", "acme projects", "leads over $5k", "what did we send globex last week"],
    )
    def test_a_question_is_interpreted(self, query: str) -> None:
        assert interpret.should_interpret(query)


class TestInterpret:
    async def test_reads_a_question_into_checked_filters(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        calls = _configure(
            monkeypatch,
            _reply(
                _filters(
                    kinds=["invoice", "spaceship"],
                    invoice_statuses=["sent", "lost"],
                    overdue=True,
                    client="Acme",
                    due_to="not a date",
                    amount_min=2500,
                )
            ),
        )

        filters = await interpret.interpret(db_session, agency, owner.id, "unpaid acme invoices over $2.5k")

        assert filters == SearchFilters(
            kinds=["invoice"], invoice_statuses=["sent"], overdue=True, client="acme", amount_min_cents=250_000
        )
        # Only the question goes to the model, with today's date; no agency records.
        prompt = calls[0]["messages"][0]["content"]
        assert "Search: unpaid acme invoices over $2.5k" in prompt
        assert datetime.now(UTC).date().isoformat() in prompt

    async def test_is_free_for_the_agency(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        _configure(monkeypatch, _reply(_filters(kinds=["task"], mine=True)))
        settings = await ai_client.get_or_create_ai_settings(db_session, agency.id)
        # An agency whose own budget and cap are used up still gets it.
        settings.monthly_budget_cents = 0
        settings.daily_user_request_cap = 0
        await db_session.commit()

        filters = await interpret.interpret(db_session, agency, owner.id, "my tasks")

        assert filters is not None and filters.mine
        event = (await db_session.execute(select(AiUsageEvent))).scalar_one()
        assert (event.feature, event.status, event.counts_toward_cap) == (FEATURE_SEARCH, "ok", False)
        assert event.cost_microcents > 0  # logged for Binx, just not charged to the agency

    async def test_search_spend_doesnt_count_toward_the_agency_budget(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        _configure(monkeypatch)
        settings = await ai_client.get_or_create_ai_settings(db_session, agency.id)
        settings.monthly_budget_cents = 1
        db_session.add(
            AiUsageEvent(
                agency_id=agency.id,
                user_id=owner.id,
                feature=FEATURE_SEARCH,
                model="claude-haiku-5-5",
                input_tokens=1,
                output_tokens=1,
                cost_cents=500,
                cost_microcents=500 * ai_client.MICROCENTS_PER_CENT,
                status="ok",
                counts_toward_cap=False,
            )
        )
        await db_session.commit()

        # $5 of search spend against a 1¢ budget: the agency's own features still run.
        await ai_client.check_budget_and_rate(db_session, agency.id, owner.id)

    async def test_respects_the_agencys_ai_off_switch(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        calls = _configure(monkeypatch)
        settings = await ai_client.get_or_create_ai_settings(db_session, agency.id)
        settings.is_enabled = False
        await db_session.commit()

        assert await interpret.interpret(db_session, agency, owner.id, "overdue invoices") is None
        assert calls == []

    async def test_binx_daily_ceiling_stops_it_quietly(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        calls = _configure(monkeypatch, _reply(_filters(overdue=True)))
        monkeypatch.setattr(ai_client.settings, "search_ai_daily_user_cap", 1)

        assert await interpret.interpret(db_session, agency, owner.id, "overdue invoices") is not None
        assert await interpret.interpret(db_session, agency, owner.id, "overdue tasks") is None
        assert len(calls) == 1

    async def test_a_failed_call_means_no_interpretation(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        _configure(monkeypatch)

        async def _boom(**kwargs):
            raise RuntimeError("network down")

        monkeypatch.setattr(ai_client, "_call_anthropic", _boom)

        assert await interpret.interpret(db_session, agency, owner.id, "overdue invoices") is None

    async def test_a_plain_name_never_calls_the_model(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        calls = _configure(monkeypatch)
        assert await interpret.interpret(db_session, agency, owner.id, "acme") is None
        assert calls == []

    async def test_repeats_are_cached_per_agency(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        calls = _configure(monkeypatch, _reply(_filters(overdue=True)), _reply(_filters(overdue=True)))
        other_owner = await make_user(db_session)
        other = await make_agency(db_session, owner=other_owner, name="Other")

        await interpret.interpret(db_session, agency, owner.id, "overdue invoices")
        await interpret.interpret(db_session, agency, owner.id, "  Overdue   invoices ")
        await interpret.interpret(db_session, other, other_owner.id, "overdue invoices")

        assert len(calls) == 2

    async def test_nothing_to_filter_on_means_no_interpretation(self, db_session, ctx, monkeypatch) -> None:
        agency, owner = ctx
        _configure(monkeypatch, _reply(_filters(text="brand guidelines final")))
        assert await interpret.interpret(db_session, agency, owner.id, "brand guidelines final") is None


class TestDescribe:
    def test_summarizes_the_checked_filters_in_plain_words(self) -> None:
        filters = SearchFilters(kinds=["invoice"], overdue=True, client="acme", amount_min_cents=500_000)
        assert interpret.describe(filters, ["invoice"]) == "Invoices · overdue · Acme · over $5,000"
