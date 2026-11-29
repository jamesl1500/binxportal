"""Global search for staff: one box that finds leads, clients, projects,
tasks, invoices, proposals, services, teammates and project files.

Two layers:

- ``search`` is the instant, as-you-type layer. Plain Postgres, one round
  trip: each kind is its own SELECT and they're glued with UNION ALL. A
  record matches when every word of the query appears somewhere in it (its
  "document" includes related names, so "acme website" finds Acme's website
  project), or when its title is a near-miss for the query (pg_trgm's
  ``word_similarity``, so "redesgin" still finds "Redesign"). Exact title
  matches rank first, then title prefixes, then title substrings, then
  matches found elsewhere in the record.

- ``search_filtered`` runs a ``SearchFilters`` (built by ``interpret.py``
  from a question like "overdue invoices for acme") as ordinary filtered
  queries. Results only ever come from the database, so the interpretation
  step can narrow or reorder what's found but never invent a record.

Everything is scoped to the caller's agency. Every kind here is one any
member can already read through its own endpoints (all ``AnyMember``).
Messages stay out on purpose: a conversation is only visible to its
participants, which a global index would leak.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import (
    Date,
    Float,
    Integer,
    String,
    Uuid,
    and_,
    case,
    cast,
    exists,
    false,
    func,
    literal,
    null,
    or_,
    select,
    true,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased
from sqlalchemy.sql import ColumnElement, Select

from binx_api.modules.agencies.models import AgencyClient, AgencyMember
from binx_api.modules.client_portal.models import ClientContact
from binx_api.modules.invoicing.models import STATUS_SENT as INVOICE_SENT
from binx_api.modules.invoicing.models import STATUS_VOID as INVOICE_VOID
from binx_api.modules.invoicing.models import Invoice
from binx_api.modules.leads.models import Lead
from binx_api.modules.projects.models import (
    STATUS_ARCHIVED,
    STATUS_COMPLETED,
    Project,
    ProjectFile,
    ProjectMember,
    ProjectTask,
    ProjectTaskList,
)
from binx_api.modules.proposals.models import Proposal
from binx_api.modules.services.models import Service, ServiceCategory
from binx_api.modules.users.models import User

KIND_LEAD = "lead"
KIND_CLIENT = "client"
KIND_PROJECT = "project"
KIND_TASK = "task"
KIND_INVOICE = "invoice"
KIND_PROPOSAL = "proposal"
KIND_SERVICE = "service"
KIND_MEMBER = "member"
KIND_FILE = "file"

KINDS: tuple[str, ...] = (
    KIND_CLIENT,
    KIND_PROJECT,
    KIND_LEAD,
    KIND_TASK,
    KIND_INVOICE,
    KIND_PROPOSAL,
    KIND_SERVICE,
    KIND_MEMBER,
    KIND_FILE,
)

MIN_QUERY_LENGTH = 2
MAX_QUERY_LENGTH = 100
# Most words a query is split into. Past this, extra words would only make
# the every-word rule fail on noise.
MAX_TOKENS = 6
# How close a title has to be to count as a near-miss. 0.5 catches a swapped
# or missing letter in a word ("redesgin", "websit") without matching
# unrelated words that just share a couple of letters.
TYPO_SIMILARITY = 0.5

INSTANT_PER_KIND = 5
FILTERED_PER_KIND = 25

# A task is done when it sits in its project's last column (see
# dashboard/service.py::my_work, which uses the same rule).
TASK_OPEN = "open"
TASK_DONE = "done"
TASK_ANY = "any"

_WHITESPACE = re.compile(r"\s+")


def normalize_query(raw: str) -> str:
    return _WHITESPACE.sub(" ", raw).strip().lower()[:MAX_QUERY_LENGTH]


def query_tokens(query: str) -> list[str]:
    """The words every match has to contain. One-letter words are dropped
    (they'd match nearly everything) unless they're digits ("Phase 2")."""
    seen: list[str] = []
    for token in query.split(" "):
        if (len(token) >= 2 or token.isdigit()) and token not in seen:
            seen.append(token)
    return seen[:MAX_TOKENS]


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _contains(column: Any, value: str) -> ColumnElement[bool]:
    return column.like(f"%{_escape_like(value)}%", escape="\\")


def _doc(*columns: Any) -> ColumnElement[str]:
    # concat_ws skips NULLs, so an empty optional field adds nothing.
    return func.lower(func.concat_ws(" ", *columns))


def _name_matches(column: Any, phrase: str) -> ColumnElement[bool]:
    """Every word of ``phrase`` is in ``column`` (case-insensitive)."""
    lowered = func.lower(column)
    return and_(true(), *[_contains(lowered, token) for token in query_tokens(normalize_query(phrase))])


@dataclass
class SearchFilters:
    """A structured search — what ``interpret.py`` turns a question into.
    Every field narrows; an empty/None field doesn't."""

    kinds: list[str] = field(default_factory=list)
    text: str = ""
    client: str | None = None
    person: str | None = None
    mine: bool = False
    overdue: bool = False
    task_state: str = TASK_ANY
    lead_statuses: list[str] = field(default_factory=list)
    project_statuses: list[str] = field(default_factory=list)
    invoice_statuses: list[str] = field(default_factory=list)
    proposal_statuses: list[str] = field(default_factory=list)
    due_from: date | None = None
    due_to: date | None = None
    created_from: date | None = None
    created_to: date | None = None
    amount_min_cents: int | None = None
    amount_max_cents: int | None = None

    def is_empty(self) -> bool:
        return self == SearchFilters(text=self.text)


# Which kinds each filter means something for. A kind a filter can't apply
# to is left out ("overdue" has no meaning for a teammate), so a filtered
# search never pads its results with records that ignore the filter.
_FILTER_KINDS: dict[str, frozenset[str]] = {
    "client": frozenset({KIND_CLIENT, KIND_PROJECT, KIND_TASK, KIND_INVOICE, KIND_PROPOSAL, KIND_FILE, KIND_LEAD}),
    "person": frozenset({KIND_TASK, KIND_LEAD, KIND_MEMBER}),
    "mine": frozenset({KIND_TASK, KIND_LEAD, KIND_PROJECT, KIND_INVOICE, KIND_PROPOSAL}),
    "overdue": frozenset({KIND_TASK, KIND_INVOICE, KIND_PROJECT}),
    "task_state": frozenset({KIND_TASK}),
    "lead_statuses": frozenset({KIND_LEAD}),
    "project_statuses": frozenset({KIND_PROJECT}),
    "invoice_statuses": frozenset({KIND_INVOICE}),
    "proposal_statuses": frozenset({KIND_PROPOSAL}),
    "due": frozenset({KIND_TASK, KIND_INVOICE, KIND_PROJECT}),
    "amount": frozenset({KIND_INVOICE, KIND_PROPOSAL, KIND_LEAD}),
}


def _active_filters(filters: SearchFilters) -> list[str]:
    active = []
    if filters.client:
        active.append("client")
    if filters.person:
        active.append("person")
    if filters.mine:
        active.append("mine")
    if filters.overdue:
        active.append("overdue")
    if filters.task_state != TASK_ANY:
        active.append("task_state")
    for name in ("lead_statuses", "project_statuses", "invoice_statuses", "proposal_statuses"):
        if getattr(filters, name):
            active.append(name)
    if filters.due_from or filters.due_to:
        active.append("due")
    if filters.amount_min_cents is not None or filters.amount_max_cents is not None:
        active.append("amount")
    return active


def kinds_for(filters: SearchFilters) -> list[str]:
    """The kinds a filtered search covers: the ones asked for (or all), less
    any an active filter can't apply to. When that leaves nothing (asking
    for "overdue proposals"), the asked-for kinds come back and the filter
    that can't apply is ignored for them."""
    asked = [kind for kind in KINDS if not filters.kinds or kind in filters.kinds]
    narrowed = [kind for kind in asked if all(kind in _FILTER_KINDS[name] for name in _active_filters(filters))]
    return narrowed or asked


@dataclass
class SearchHit:
    kind: str
    id: uuid.UUID
    title: str
    subtitle: str | None
    status: str | None
    url: str
    parent_id: uuid.UUID | None = None
    amount_cents: int | None = None
    currency: str | None = None
    due_date: date | None = None


@dataclass
class _Ctx:
    agency_id: uuid.UUID
    user_id: uuid.UUID
    text: str
    tokens: list[str]
    filters: SearchFilters | None
    limit: int
    today: date

    def applies(self, name: str, kind: str) -> bool:
        return self.filters is not None and kind in _FILTER_KINDS[name]


def _typo_tolerant(token: str) -> bool:
    # Short words and numbers have too few trigrams for a near-miss to mean
    # anything ("inv" vs "ink", "2024" vs "2025").
    return len(token) >= 4 and token.isalpha()


def _text_match(ctx: _Ctx, title: Any, doc: ColumnElement[str]) -> tuple[Any, Any]:
    """(condition, score) for the query text against a record's title and
    its whole document. No text (a purely filtered search) matches
    everything with a flat score, so ordering falls to each kind's own
    sort (soonest due first, newest first)."""
    if not ctx.text:
        return true(), literal(0.0, Float)
    lowered_title = func.lower(title)
    escaped = _escape_like(ctx.text)
    if not ctx.tokens:
        return false(), literal(0.0, Float)
    every_word = and_(*[_contains(doc, token) for token in ctx.tokens])
    # Each word has to be there, or be a near-miss for a word in the title.
    # Per word, not for the whole query: "acme website" must not match
    # another client's "Website redesign" just because half of it is close.
    # Only real words get the leeway; pg_trgm ignores symbols, so "50%"
    # would otherwise match "500".
    condition = and_(
        *[
            or_(_contains(doc, token), func.word_similarity(token, lowered_title) >= TYPO_SIMILARITY)
            if _typo_tolerant(token)
            else _contains(doc, token)
            for token in ctx.tokens
        ]
    )
    similarity = func.word_similarity(ctx.text, lowered_title)
    score = (
        case((lowered_title == ctx.text, 100.0), else_=0.0)
        + case((lowered_title.like(f"{escaped}%", escape="\\"), 40.0), else_=0.0)
        + case((lowered_title.like(f"%{escaped}%", escape="\\"), 20.0), else_=0.0)
        + case((every_word, 15.0), else_=0.0)
        + cast(similarity, Float) * 30.0
    )
    return condition, score


def _created_range(ctx: _Ctx, column: Any) -> list[ColumnElement[bool]]:
    if ctx.filters is None:
        return []
    conditions = []
    if ctx.filters.created_from:
        conditions.append(func.date(column) >= ctx.filters.created_from)
    if ctx.filters.created_to:
        conditions.append(func.date(column) <= ctx.filters.created_to)
    return conditions


def _due_range(ctx: _Ctx, kind: str, column: Any) -> list[ColumnElement[bool]]:
    if not ctx.applies("due", kind):
        return []
    assert ctx.filters is not None
    conditions = []
    if ctx.filters.due_from:
        conditions.append(column >= ctx.filters.due_from)
    if ctx.filters.due_to:
        conditions.append(column <= ctx.filters.due_to)
    return conditions


def _amount_range(ctx: _Ctx, kind: str, column: Any) -> list[ColumnElement[bool]]:
    if not ctx.applies("amount", kind):
        return []
    assert ctx.filters is not None
    conditions = []
    if ctx.filters.amount_min_cents is not None:
        conditions.append(column >= ctx.filters.amount_min_cents)
    if ctx.filters.amount_max_cents is not None:
        conditions.append(column <= ctx.filters.amount_max_cents)
    return conditions


def _row(
    ctx: _Ctx,
    *,
    kind: str,
    id_: ColumnElement[uuid.UUID],
    title: Any,
    subtitle: Any,
    status: Any,
    score: Any,
    order_by: list[Any],
    parent_id: Any = None,
    amount_cents: Any = None,
    currency: Any = None,
    date_: Any = None,
) -> Select[Any]:
    """The common column shape every kind's SELECT produces, so they can
    share one UNION ALL. ``rank`` is the row's place in its kind's own
    order (``order_by`` runs after score)."""
    ordering = [score.desc(), *order_by]
    return select(
        literal(kind, String).label("kind"),
        id_.label("id"),
        cast(title, String).label("title"),
        cast(subtitle if subtitle is not None else null(), String).label("subtitle"),
        cast(status if status is not None else null(), String).label("status"),
        cast(parent_id if parent_id is not None else null(), Uuid).label("parent_id"),
        cast(amount_cents if amount_cents is not None else null(), Integer).label("amount_cents"),
        cast(currency if currency is not None else null(), String).label("currency"),
        cast(date_ if date_ is not None else null(), Date).label("due_date"),
        cast(score, Float).label("score"),
        func.row_number().over(order_by=ordering).label("rank"),
    ).limit(ctx.limit)


def _leads(ctx: _Ctx) -> Select[Any]:
    owner = aliased(User)
    doc = _doc(Lead.name, Lead.contact_name, Lead.contact_email, Lead.website, Lead.notes)
    condition, score = _text_match(ctx, Lead.name, doc)
    conditions = [Lead.agency_id == ctx.agency_id, condition, *_created_range(ctx, Lead.created_at)]
    if (f := ctx.filters) is not None:
        if f.lead_statuses:
            conditions.append(Lead.status.in_(f.lead_statuses))
        if f.mine:
            conditions.append(Lead.owner_id == ctx.user_id)
        if f.person:
            conditions.append(_name_matches(owner.full_name, f.person))
        if f.client:
            conditions.append(_name_matches(Lead.name, f.client))
        conditions += _amount_range(ctx, KIND_LEAD, Lead.estimated_value_cents)
    return (
        _row(
            ctx,
            kind=KIND_LEAD,
            id_=Lead.id,
            title=Lead.name,
            subtitle=func.coalesce(Lead.contact_name, Lead.contact_email),
            status=Lead.status,
            score=score,
            order_by=[Lead.updated_at.desc()],
            amount_cents=Lead.estimated_value_cents,
        )
        .select_from(Lead)
        .outerjoin(owner, owner.id == Lead.owner_id)
        .where(*conditions)
    )


def _clients(ctx: _Ctx) -> Select[Any]:
    contact_user = aliased(User)
    contacts = (
        select(
            func.string_agg(func.concat_ws(" ", contact_user.full_name, contact_user.email, ClientContact.title), " ")
        )
        .select_from(ClientContact)
        .join(contact_user, contact_user.id == ClientContact.user_id)
        .where(ClientContact.client_id == AgencyClient.id)
        .correlate(AgencyClient)
        .scalar_subquery()
    )
    doc = _doc(
        AgencyClient.name,
        AgencyClient.primary_contact_name,
        AgencyClient.primary_contact_email,
        AgencyClient.billing_email,
        AgencyClient.website,
        contacts,
    )
    condition, score = _text_match(ctx, AgencyClient.name, doc)
    conditions = [AgencyClient.agency_id == ctx.agency_id, condition, *_created_range(ctx, AgencyClient.created_at)]
    if ctx.filters is not None and ctx.filters.client:
        conditions.append(_name_matches(AgencyClient.name, ctx.filters.client))
    return _row(
        ctx,
        kind=KIND_CLIENT,
        id_=AgencyClient.id,
        title=AgencyClient.name,
        subtitle=func.coalesce(AgencyClient.primary_contact_name, AgencyClient.primary_contact_email),
        status=case((AgencyClient.is_active, "active"), else_="inactive"),
        # A past client still turns up, just below current ones.
        score=score - case((AgencyClient.is_active, 0.0), else_=5.0),
        order_by=[AgencyClient.name],
    ).where(*conditions)


def _project_is_open() -> ColumnElement[bool]:
    return Project.status.not_in((STATUS_COMPLETED, STATUS_ARCHIVED))


def _projects(ctx: _Ctx) -> Select[Any]:
    doc = _doc(Project.name, Project.description, AgencyClient.name)
    condition, score = _text_match(ctx, Project.name, doc)
    conditions = [
        Project.agency_id == ctx.agency_id,
        condition,
        *_created_range(ctx, Project.created_at),
        *_due_range(ctx, KIND_PROJECT, Project.due_date),
    ]
    order_by: list[Any] = [Project.updated_at.desc()]
    if (f := ctx.filters) is not None:
        if f.project_statuses:
            conditions.append(Project.status.in_(f.project_statuses))
        if f.overdue:
            conditions += [Project.due_date < ctx.today, _project_is_open()]
            order_by = [Project.due_date]
        if f.mine:
            on_team = exists().where(ProjectMember.project_id == Project.id, ProjectMember.user_id == ctx.user_id)
            conditions.append(or_(on_team, Project.created_by_id == ctx.user_id))
        if f.client:
            conditions.append(_name_matches(AgencyClient.name, f.client))
        if f.due_from or f.due_to:
            order_by = [Project.due_date]
    return (
        _row(
            ctx,
            kind=KIND_PROJECT,
            id_=Project.id,
            title=Project.name,
            subtitle=AgencyClient.name,
            status=Project.status,
            score=score - case((Project.status == STATUS_ARCHIVED, 5.0), else_=0.0),
            order_by=order_by,
            date_=Project.due_date,
        )
        .select_from(Project)
        .join(AgencyClient, AgencyClient.id == Project.client_id)
        .where(*conditions)
    )


def _done_list_ids() -> Any:
    last_position = (
        select(ProjectTaskList.project_id, func.max(ProjectTaskList.position).label("max_pos"))
        .group_by(ProjectTaskList.project_id)
        .subquery()
    )
    return (
        select(ProjectTaskList.id)
        .join(
            last_position,
            (ProjectTaskList.project_id == last_position.c.project_id)
            & (ProjectTaskList.position == last_position.c.max_pos),
        )
        .scalar_subquery()
    )


def _tasks(ctx: _Ctx) -> Select[Any]:
    assignee = aliased(User)
    is_done = ProjectTask.list_id.in_(_done_list_ids())
    doc = _doc(ProjectTask.title, ProjectTask.description, Project.name, AgencyClient.name)
    condition, score = _text_match(ctx, ProjectTask.title, doc)
    conditions = [
        Project.agency_id == ctx.agency_id,
        condition,
        *_created_range(ctx, ProjectTask.created_at),
        *_due_range(ctx, KIND_TASK, ProjectTask.due_date),
    ]
    order_by: list[Any] = [ProjectTask.updated_at.desc()]
    if (f := ctx.filters) is not None:
        if f.task_state == TASK_OPEN:
            conditions.append(~is_done)
        elif f.task_state == TASK_DONE:
            conditions.append(is_done)
        if f.overdue:
            conditions += [ProjectTask.due_date < ctx.today, ~is_done]
        if f.mine:
            conditions.append(ProjectTask.assignee_id == ctx.user_id)
        if f.person:
            conditions.append(_name_matches(assignee.full_name, f.person))
        if f.client:
            conditions.append(_name_matches(AgencyClient.name, f.client))
        if f.overdue or f.due_from or f.due_to:
            order_by = [ProjectTask.due_date]
    return (
        _row(
            ctx,
            kind=KIND_TASK,
            id_=ProjectTask.id,
            title=ProjectTask.title,
            subtitle=func.concat_ws(" · ", Project.name, ProjectTaskList.name),
            status=case((is_done, TASK_DONE), else_=TASK_OPEN),
            # Finished work still turns up, below what's still open.
            score=score - case((is_done, 3.0), else_=0.0),
            order_by=order_by,
            parent_id=Project.id,
            date_=ProjectTask.due_date,
        )
        .select_from(ProjectTask)
        .join(Project, Project.id == ProjectTask.project_id)
        .join(AgencyClient, AgencyClient.id == Project.client_id)
        .join(ProjectTaskList, ProjectTaskList.id == ProjectTask.list_id)
        .outerjoin(assignee, assignee.id == ProjectTask.assignee_id)
        .where(*conditions)
    )


def _invoices(ctx: _Ctx) -> Select[Any]:
    doc = _doc(Invoice.number, AgencyClient.name, Project.name, Invoice.notes)
    condition, score = _text_match(ctx, Invoice.number, doc)
    conditions = [
        Invoice.agency_id == ctx.agency_id,
        condition,
        *_created_range(ctx, Invoice.created_at),
        *_due_range(ctx, KIND_INVOICE, Invoice.due_date),
        *_amount_range(ctx, KIND_INVOICE, Invoice.total_cents),
    ]
    order_by: list[Any] = [Invoice.created_at.desc()]
    if (f := ctx.filters) is not None:
        if f.invoice_statuses:
            conditions.append(Invoice.status.in_(f.invoice_statuses))
        if f.overdue:
            # Overdue = issued, unpaid and past its due date (draft, paid
            # and void invoices can't be).
            conditions += [Invoice.status == INVOICE_SENT, Invoice.due_date < ctx.today]
        if f.mine:
            conditions.append(Invoice.created_by_id == ctx.user_id)
        if f.client:
            conditions.append(_name_matches(AgencyClient.name, f.client))
        if f.overdue or f.due_from or f.due_to:
            order_by = [Invoice.due_date]
    return (
        _row(
            ctx,
            kind=KIND_INVOICE,
            id_=Invoice.id,
            title=Invoice.number,
            subtitle=func.concat_ws(" · ", AgencyClient.name, Project.name),
            status=Invoice.status,
            score=score - case((Invoice.status == INVOICE_VOID, 5.0), else_=0.0),
            order_by=order_by,
            amount_cents=Invoice.total_cents,
            currency=Invoice.currency,
            date_=Invoice.due_date,
        )
        .select_from(Invoice)
        .join(AgencyClient, AgencyClient.id == Invoice.client_id)
        .outerjoin(Project, Project.id == Invoice.project_id)
        .where(*conditions)
    )


def _proposals(ctx: _Ctx) -> Select[Any]:
    lead = aliased(Lead)
    doc = _doc(Proposal.title, Proposal.recipient_name, Proposal.recipient_email, AgencyClient.name, lead.name)
    condition, score = _text_match(ctx, Proposal.title, doc)
    conditions = [
        Proposal.agency_id == ctx.agency_id,
        condition,
        *_created_range(ctx, Proposal.created_at),
        *_amount_range(ctx, KIND_PROPOSAL, Proposal.total_cents),
    ]
    if (f := ctx.filters) is not None:
        if f.proposal_statuses:
            conditions.append(Proposal.status.in_(f.proposal_statuses))
        if f.mine:
            conditions.append(Proposal.created_by_id == ctx.user_id)
        if f.client:
            conditions.append(
                or_(
                    _name_matches(AgencyClient.name, f.client),
                    _name_matches(lead.name, f.client),
                    _name_matches(Proposal.recipient_name, f.client),
                )
            )
    return (
        _row(
            ctx,
            kind=KIND_PROPOSAL,
            id_=Proposal.id,
            title=Proposal.title,
            subtitle=func.coalesce(AgencyClient.name, lead.name, Proposal.recipient_name),
            status=Proposal.status,
            score=score,
            order_by=[Proposal.updated_at.desc()],
            amount_cents=Proposal.total_cents,
            currency=Proposal.currency,
        )
        .select_from(Proposal)
        .outerjoin(AgencyClient, AgencyClient.id == Proposal.client_id)
        .outerjoin(lead, lead.id == Proposal.lead_id)
        .where(*conditions)
    )


def _services(ctx: _Ctx) -> Select[Any]:
    doc = _doc(Service.name, Service.description, ServiceCategory.name)
    condition, score = _text_match(ctx, Service.name, doc)
    return (
        _row(
            ctx,
            kind=KIND_SERVICE,
            id_=Service.id,
            title=Service.name,
            subtitle=ServiceCategory.name,
            status=case((Service.is_archived, "archived"), else_="active"),
            score=score - case((Service.is_archived, 5.0), else_=0.0),
            order_by=[Service.name],
        )
        .select_from(Service)
        .outerjoin(ServiceCategory, ServiceCategory.id == Service.category_id)
        .where(Service.agency_id == ctx.agency_id, condition, *_created_range(ctx, Service.created_at))
    )


def _members(ctx: _Ctx) -> Select[Any]:
    doc = _doc(User.full_name, User.email, User.user_name, User.job_title, AgencyMember.title)
    condition, score = _text_match(ctx, User.full_name, doc)
    conditions = [AgencyMember.agency_id == ctx.agency_id, condition]
    if ctx.filters is not None and ctx.filters.person:
        conditions.append(_name_matches(User.full_name, ctx.filters.person))
    return (
        _row(
            ctx,
            kind=KIND_MEMBER,
            id_=AgencyMember.id,
            title=User.full_name,
            subtitle=func.coalesce(AgencyMember.title, User.job_title, User.email),
            status=AgencyMember.role,
            score=score,
            order_by=[User.full_name],
        )
        .select_from(AgencyMember)
        .join(User, User.id == AgencyMember.user_id)
        .where(*conditions)
    )


def _files(ctx: _Ctx) -> Select[Any]:
    doc = _doc(ProjectFile.file_name, Project.name, AgencyClient.name)
    condition, score = _text_match(ctx, ProjectFile.file_name, doc)
    conditions = [Project.agency_id == ctx.agency_id, condition, *_created_range(ctx, ProjectFile.created_at)]
    if ctx.filters is not None and ctx.filters.client:
        conditions.append(_name_matches(AgencyClient.name, ctx.filters.client))
    return (
        _row(
            ctx,
            kind=KIND_FILE,
            id_=ProjectFile.id,
            title=ProjectFile.file_name,
            subtitle=Project.name,
            status=null(),
            score=score,
            order_by=[ProjectFile.created_at.desc()],
            parent_id=Project.id,
        )
        .select_from(ProjectFile)
        .join(Project, Project.id == ProjectFile.project_id)
        .join(AgencyClient, AgencyClient.id == Project.client_id)
        .where(*conditions)
    )


_BUILDERS = {
    KIND_LEAD: _leads,
    KIND_CLIENT: _clients,
    KIND_PROJECT: _projects,
    KIND_TASK: _tasks,
    KIND_INVOICE: _invoices,
    KIND_PROPOSAL: _proposals,
    KIND_SERVICE: _services,
    KIND_MEMBER: _members,
    KIND_FILE: _files,
}


def hit_url(kind: str, id_: uuid.UUID, parent_id: uuid.UUID | None) -> str:
    match kind:
        case "lead":
            return f"/leads/{id_}"
        case "client":
            return f"/clients/{id_}"
        case "project":
            return f"/projects/{id_}"
        case "task":
            return f"/projects/{parent_id}/board?task={id_}"
        case "invoice":
            return f"/invoices/{id_}"
        case "proposal":
            return f"/proposals/{id_}"
        case "service":
            return "/settings/services"
        case "member":
            return f"/team/{id_}"
        case "file":
            return f"/projects/{parent_id}/files"
    raise ValueError(kind)


async def _run(db: AsyncSession, ctx: _Ctx, kinds: list[str]) -> list[SearchHit]:
    parts = [_BUILDERS[kind](ctx).subquery() for kind in kinds]
    combined = union_all(*[select(part) for part in parts]).subquery()
    kind_order = case({kind: index for index, kind in enumerate(KINDS)}, value=combined.c.kind)
    rows = (
        await db.execute(
            select(combined).order_by(combined.c.score.desc(), combined.c.rank, kind_order, combined.c.title)
        )
    ).all()
    return [
        SearchHit(
            kind=row.kind,
            id=row.id,
            title=row.title,
            subtitle=row.subtitle or None,
            status=row.status,
            url=hit_url(row.kind, row.id, row.parent_id),
            parent_id=row.parent_id,
            amount_cents=row.amount_cents,
            currency=row.currency,
            due_date=row.due_date,
        )
        for row in rows
    ]


async def search(
    db: AsyncSession,
    agency_id: uuid.UUID,
    user_id: uuid.UUID,
    raw_query: str,
    *,
    per_kind: int = INSTANT_PER_KIND,
) -> list[SearchHit]:
    """The as-you-type search. Best matches first across every kind, up to
    ``per_kind`` of each. A query under two characters finds nothing."""
    text = normalize_query(raw_query)
    if len(text) < MIN_QUERY_LENGTH:
        return []
    ctx = _Ctx(
        agency_id=agency_id,
        user_id=user_id,
        text=text,
        tokens=query_tokens(text),
        filters=None,
        limit=per_kind,
        today=datetime.now(UTC).date(),
    )
    return await _run(db, ctx, list(KINDS))


async def search_filtered(
    db: AsyncSession,
    agency_id: uuid.UUID,
    user_id: uuid.UUID,
    filters: SearchFilters,
    *,
    per_kind: int = FILTERED_PER_KIND,
) -> list[SearchHit]:
    text = normalize_query(filters.text)
    ctx = _Ctx(
        agency_id=agency_id,
        user_id=user_id,
        text=text if len(text) >= MIN_QUERY_LENGTH else "",
        tokens=query_tokens(text),
        filters=filters,
        limit=per_kind,
        today=datetime.now(UTC).date(),
    )
    return await _run(db, ctx, kinds_for(filters))
