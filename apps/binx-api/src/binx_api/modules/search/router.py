"""``/agencies/{agency_id}/search`` — the staff app's global search.

``GET ""`` is the instant, as-you-type search. ``GET /interpret`` reads a
question-like query ("overdue invoices for acme") into filters and runs
them; the web app calls it only when the instant response says
``can_interpret``. See service.py and interpret.py.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from binx_api.core.dependencies import CurrentUser, DbSession
from binx_api.modules.agencies.dependencies import require_agency_role
from binx_api.modules.agencies.models import ROLE_ADMIN, ROLE_MEMBER, ROLE_OWNER, Agency
from binx_api.modules.search import interpret as interpret_module
from binx_api.modules.search import service
from binx_api.modules.search.schemas import InterpretedResultsRead, SearchHitRead, SearchResultsRead

router = APIRouter(prefix="/agencies/{agency_id}/search", tags=["search"])

AnyMember = Annotated[tuple[Agency, str], Depends(require_agency_role(ROLE_OWNER, ROLE_ADMIN, ROLE_MEMBER))]
SearchQuery = Annotated[str, Query(max_length=200)]


def _hits(hits: list[service.SearchHit]) -> list[SearchHitRead]:
    return [
        SearchHitRead(
            kind=hit.kind,
            id=hit.id,
            title=hit.title,
            subtitle=hit.subtitle,
            status=hit.status,
            url=hit.url,
            amount_cents=hit.amount_cents,
            currency=hit.currency,
            due_date=hit.due_date,
        )
        for hit in hits
    ]


@router.get("", response_model=SearchResultsRead)
async def search(
    db: DbSession, agency_and_role: AnyMember, current_user: CurrentUser, q: SearchQuery = ""
) -> SearchResultsRead:
    agency, _role = agency_and_role
    hits = await service.search(db, agency.id, current_user.id, q)
    return SearchResultsRead(query=q, hits=_hits(hits), can_interpret=interpret_module.should_interpret(q))


@router.get("/interpret", response_model=InterpretedResultsRead)
async def interpret(
    db: DbSession, agency_and_role: AnyMember, current_user: CurrentUser, q: SearchQuery = ""
) -> InterpretedResultsRead:
    agency, _role = agency_and_role
    filters = await interpret_module.interpret(db, agency, current_user.id, q)
    if filters is None:
        return InterpretedResultsRead(query=q, interpreted=False, hits=[])
    hits = await service.search_filtered(db, agency.id, current_user.id, filters)
    currency = await interpret_module.agency_currency(db, agency.id)
    summary = interpret_module.describe(filters, service.kinds_for(filters), currency)
    return InterpretedResultsRead(query=q, interpreted=True, summary=summary, hits=_hits(hits))
