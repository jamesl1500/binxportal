"""Understanding a search typed as a question ("overdue invoices for acme",
"my tasks due this week", "leads we haven't contacted") by turning it into
``SearchFilters``, which ``service.search_filtered`` then runs as ordinary
database queries.

The model only translates. It's handed the question, today's date and the
allowed values, never any agency records, and it returns filters, never
results. Every value it returns is checked against what's allowed here
before it's used (an unknown status or a bad date is dropped), so the worst
a wrong reading can do is narrow a search the wrong way. The instant
results are always shown alongside.

Binx pays for this (``FEATURE_SEARCH`` is in ``PLATFORM_PAID_FEATURES``), so
it never touches an agency's AI budget or its members' daily caps. It does
respect an agency's AI off switch. Any failure (not configured, switched
off, Binx's daily ceiling, a network error, a refusal) just means no
interpretation, and search carries on without it.
"""

from __future__ import annotations

import logging
import re
import time
import uuid
from collections import OrderedDict
from datetime import UTC, date, datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core.errors import capture_error
from binx_api.modules.agencies.models import Agency
from binx_api.modules.ai import client as ai_client
from binx_api.modules.ai.models import FEATURE_SEARCH
from binx_api.modules.invoicing.models import AgencyBillingSettings
from binx_api.modules.leads.models import LEAD_STATUSES
from binx_api.modules.search.service import (
    KINDS,
    MAX_QUERY_LENGTH,
    TASK_ANY,
    TASK_DONE,
    TASK_OPEN,
    SearchFilters,
    normalize_query,
)

logger = logging.getLogger(__name__)

PROJECT_STATUSES = ["planning", "active", "on_hold", "waiting_on_client", "completed", "archived"]
INVOICE_STATUSES = ["draft", "sent", "paid", "void"]
PROPOSAL_STATUSES = ["draft", "sent", "viewed", "signed", "declined"]
TASK_STATES = [TASK_OPEN, TASK_DONE, TASK_ANY]

# Words that suggest a query is a question with filters in it rather than a
# name. A plain name ("acme", "website redesign") never pays for a model
# call; the instant search already answers it.
_FILTER_WORDS = frozenset(
    """
    overdue due late unpaid paid outstanding owed owing draft drafts sent signed declined viewed void voided
    open done finished completed complete active archived planning hold waiting pending
    my mine me i assigned unassigned owned
    today tomorrow yesterday week weeks month months year quarter last this next past recent recently
    over under above below before after since between more less than without with no not any
    new contacted qualified won lost
    lead leads client clients project projects task tasks todo todos invoice invoices bill bills
    proposal proposals service services file files teammate teammates member members who
    """.split()
)
_MONEY = re.compile(r"[$€£]\s?\d|\d+\s?k\b")

_CACHE_TTL_SECONDS = 15 * 60
_CACHE_SIZE = 512
_cache: OrderedDict[tuple[uuid.UUID, str, date], tuple[float, SearchFilters | None]] = OrderedDict()


def should_interpret(raw_query: str) -> bool:
    """Whether a query is worth reading as a question. Three or more words,
    a filter word ("overdue", "my", "invoices"), or an amount."""
    query = normalize_query(raw_query)
    words = query.split(" ")
    if len(query) < 3:
        return False
    if len(words) >= 3 or _MONEY.search(query):
        return True
    return any(word.strip("?.,!") in _FILTER_WORDS for word in words)


def _nullable(schema: dict[str, Any]) -> dict[str, Any]:
    return {**schema, "type": [schema["type"], "null"]}


def _enum_list(values: list[str]) -> dict[str, Any]:
    return {"type": "array", "items": {"type": "string", "enum": values}}


_PROPERTIES: dict[str, Any] = {
    "kinds": {**_enum_list(list(KINDS)), "description": "Record types asked for. Empty = any type."},
    "text": {
        "type": "string",
        "description": "Words to match in names and titles, with filter words removed. Empty if none.",
    },
    "client": _nullable({"type": "string", "description": "A client or company name the query is about"}),
    "person": _nullable({"type": "string", "description": "A teammate's name (assignee or owner)"}),
    "mine": {"type": "boolean", "description": "Records that are the searcher's own (my/mine/assigned to me)"},
    "overdue": {"type": "boolean"},
    "task_state": {"type": "string", "enum": TASK_STATES},
    "lead_statuses": _enum_list(LEAD_STATUSES),
    "project_statuses": _enum_list(PROJECT_STATUSES),
    "invoice_statuses": _enum_list(INVOICE_STATUSES),
    "proposal_statuses": _enum_list(PROPOSAL_STATUSES),
    "due_from": _nullable({"type": "string", "description": "YYYY-MM-DD"}),
    "due_to": _nullable({"type": "string", "description": "YYYY-MM-DD"}),
    "created_from": _nullable({"type": "string", "description": "YYYY-MM-DD"}),
    "created_to": _nullable({"type": "string", "description": "YYYY-MM-DD"}),
    "amount_min": _nullable({"type": "number", "description": "In whole currency units, e.g. 5000 for $5k"}),
    "amount_max": _nullable({"type": "number", "description": "In whole currency units"}),
}

_FORMAT = {
    "type": "json_schema",
    "schema": {
        "type": "object",
        "properties": _PROPERTIES,
        "required": list(_PROPERTIES),
        "additionalProperties": False,
    },
}

_SYSTEM = (
    "You turn a search typed into an agency management app into structured filters. You never answer "
    "the search yourself and never make up records: you only fill in the filters.\n\n"
    "Record types: client, project, lead (a prospect not yet a client), task (on a project board), "
    "invoice, proposal (a priced agreement sent to sign), service (the agency's catalog of offerings), "
    "member (a teammate), file (a file uploaded to a project).\n\n"
    "Meanings:\n"
    '- Unpaid / outstanding / owed invoices: invoice_statuses ["sent"]. Overdue: overdue = true.\n'
    '- Won deals: lead_statuses ["won"] or proposal_statuses ["signed"] if they said proposals.\n'
    '- Leads not contacted yet / fresh leads: lead_statuses ["new"]. Open leads: new, contacted, '
    "qualified, proposal.\n"
    '- Open / unfinished / to do tasks: task_state "open". Finished tasks: "done".\n'
    '- Active projects: project_statuses ["active"]. Stuck on the client: ["waiting_on_client"].\n'
    '- "My", "mine", "assigned to me", "I own": mine = true.\n'
    '- "Due this week" etc. fill due_from/due_to. "Created / added / new this month" fill created_*. '
    "Weeks start on Monday.\n"
    '- "For acme", "acme\'s": client = "acme". "Sam\'s tasks", "assigned to Sam": person = "Sam".\n'
    '- Amounts are whole units of the agency\'s currency ("over $5k" = amount_min 5000).\n\n'
    "Put any remaining words that name something (a project or file name, a topic) in text, and leave "
    "out words you turned into filters, record-type words, and filler. If the search is just a name or "
    "keywords with nothing to filter on, put it all in text and leave every filter empty."
)


def _parse_date(value: Any) -> date | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def _parse_cents(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        return None
    return round(value * 100)


def _clean_name(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = normalize_query(value)
    return cleaned if len(cleaned) >= 2 else None


def _allowed(values: Any, allowed: list[str] | tuple[str, ...]) -> list[str]:
    if not isinstance(values, list):
        return []
    return [value for value in dict.fromkeys(values) if value in allowed]


def filters_from_model(data: Any) -> SearchFilters:
    """The model's JSON, checked field by field. Anything not on the allowed
    lists, or not shaped as expected, is dropped rather than trusted."""
    if not isinstance(data, dict):
        return SearchFilters()
    task_state = data.get("task_state")
    text = data.get("text")
    return SearchFilters(
        kinds=_allowed(data.get("kinds"), KINDS),
        text=normalize_query(text) if isinstance(text, str) else "",
        client=_clean_name(data.get("client")),
        person=_clean_name(data.get("person")),
        mine=data.get("mine") is True,
        overdue=data.get("overdue") is True,
        task_state=task_state if task_state in TASK_STATES else TASK_ANY,
        lead_statuses=_allowed(data.get("lead_statuses"), LEAD_STATUSES),
        project_statuses=_allowed(data.get("project_statuses"), PROJECT_STATUSES),
        invoice_statuses=_allowed(data.get("invoice_statuses"), INVOICE_STATUSES),
        proposal_statuses=_allowed(data.get("proposal_statuses"), PROPOSAL_STATUSES),
        due_from=_parse_date(data.get("due_from")),
        due_to=_parse_date(data.get("due_to")),
        created_from=_parse_date(data.get("created_from")),
        created_to=_parse_date(data.get("created_to")),
        amount_min_cents=_parse_cents(data.get("amount_min")),
        amount_max_cents=_parse_cents(data.get("amount_max")),
    )


def _cache_get(key: tuple[uuid.UUID, str, date]) -> tuple[bool, SearchFilters | None]:
    entry = _cache.get(key)
    if entry is None:
        return False, None
    stored_at, filters = entry
    if time.monotonic() - stored_at > _CACHE_TTL_SECONDS:
        del _cache[key]
        return False, None
    _cache.move_to_end(key)
    return True, filters


def _cache_put(key: tuple[uuid.UUID, str, date], filters: SearchFilters | None) -> None:
    _cache[key] = (time.monotonic(), filters)
    _cache.move_to_end(key)
    while len(_cache) > _CACHE_SIZE:
        _cache.popitem(last=False)


def clear_cache() -> None:
    _cache.clear()


async def agency_currency(db: AsyncSession, agency_id: uuid.UUID) -> str:
    currency = (
        await db.execute(select(AgencyBillingSettings.currency).where(AgencyBillingSettings.agency_id == agency_id))
    ).scalar_one_or_none()
    return currency or "USD"


async def interpret(db: AsyncSession, agency: Agency, user_id: uuid.UUID, raw_query: str) -> SearchFilters | None:
    """Filters for a question-like query, or None when there's nothing to
    filter on or the interpretation isn't available. Never raises.

    Cached per agency, query and day (relative dates like "this week"
    depend on the day), so retyping or paging back through a search is free.
    "Mine" is resolved at query time, so one cached reading serves the
    whole agency."""
    query = normalize_query(raw_query)[:MAX_QUERY_LENGTH]
    if not should_interpret(query):
        return None
    today = datetime.now(UTC).date()
    key = (agency.id, query, today)
    hit, cached = _cache_get(key)
    if hit:
        return cached

    currency = await agency_currency(db, agency.id)
    prompt = (
        f"Today is {today.isoformat()} ({today.strftime('%A')}). The agency's currency is {currency}.\n\n"
        f"Search: {query}"
    )
    try:
        result = await ai_client.complete(
            db,
            agency.id,
            user_id,
            feature=FEATURE_SEARCH,
            system=_SYSTEM,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=400,
            effort="low",
            response_format=_FORMAT,
            fast=True,
            platform_paid=True,
        )
        data = ai_client.parse_json(result)
    except HTTPException as exc:
        # Not configured, switched off, over Binx's daily ceiling, or a
        # failed call (already logged by complete()). Search goes on
        # without it; a failed call isn't cached, so it's retried next time.
        logger.info("search interpretation unavailable: %s", exc.detail)
        return None
    except Exception as exc:
        await capture_error(exc)
        return None

    filters = filters_from_model(data)
    # Nothing to filter on: the instant results already cover a plain name.
    interpreted = None if filters.is_empty() else filters
    _cache_put(key, interpreted)
    return interpreted


_KIND_PLURAL = {
    "lead": "Leads",
    "client": "Clients",
    "project": "Projects",
    "task": "Tasks",
    "invoice": "Invoices",
    "proposal": "Proposals",
    "service": "Services",
    "member": "Teammates",
    "file": "Files",
}

_STATUS_WORD = {
    "on_hold": "on hold",
    "waiting_on_client": "waiting on client",
    "sent": "sent",
}


def _statuses(values: list[str]) -> str:
    return " or ".join(_STATUS_WORD.get(value, value) for value in values)


def _range(label: str, start: date | None, end: date | None) -> str | None:
    def fmt(day: date) -> str:
        return f"{day.strftime('%b')} {day.day}"

    if start and end:
        return f"{label} {fmt(start)} – {fmt(end)}" if start != end else f"{label} {fmt(start)}"
    if start:
        return f"{label} from {fmt(start)}"
    if end:
        return f"{label} by {fmt(end)}"
    return None


_CURRENCY_SYMBOL = {"USD": "$", "CAD": "$", "AUD": "$", "NZD": "$", "EUR": "€", "GBP": "£"}


def _amount(cents: int, currency: str) -> str:
    whole = f"{cents / 100:,.0f}"
    symbol = _CURRENCY_SYMBOL.get(currency)
    return f"{symbol}{whole}" if symbol else f"{whole} {currency}"


def describe(filters: SearchFilters, kinds: list[str], currency: str = "USD") -> str:
    """A plain summary of what's being shown, built from the checked
    filters (not from the model's wording), e.g. "Invoices · overdue ·
    Acme"."""
    parts: list[str] = []
    if len(kinds) == 1 or (filters.kinds and len(kinds) <= 3):
        parts.append(", ".join(_KIND_PLURAL[kind] for kind in kinds))
    if filters.mine:
        parts.append("yours")
    if filters.overdue:
        parts.append("overdue")
    if filters.task_state == TASK_OPEN:
        parts.append("open")
    elif filters.task_state == TASK_DONE:
        parts.append("done")
    for values in (
        filters.lead_statuses,
        filters.project_statuses,
        filters.invoice_statuses,
        filters.proposal_statuses,
    ):
        if values:
            parts.append(_statuses(values))
    if filters.client:
        parts.append(filters.client.title())
    if filters.person:
        parts.append(f"for {filters.person.title()}")
    for label, start, end in (
        ("due", filters.due_from, filters.due_to),
        ("created", filters.created_from, filters.created_to),
    ):
        if text := _range(label, start, end):
            parts.append(text)
    if filters.amount_min_cents is not None:
        parts.append(f"over {_amount(filters.amount_min_cents, currency)}")
    if filters.amount_max_cents is not None:
        parts.append(f"under {_amount(filters.amount_max_cents, currency)}")
    if filters.text:
        parts.append(f"“{filters.text}”")
    return " · ".join(parts) or "Best matches"
