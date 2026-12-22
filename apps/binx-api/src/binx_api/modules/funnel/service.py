"""The signup funnel: visits to the signup page, then how far the accounts
created in the same window have got.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import ColumnElement, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.modules.agencies.models import ROLE_OWNER, AgencyClient, AgencyMember
from binx_api.modules.boards.models import APPROVAL_APPROVED, BoardItem, BoardItemVersion, ProjectBoard
from binx_api.modules.client_portal.models import ClientContact, ClientInvitation
from binx_api.modules.funnel.models import (
    EVENT_DEMO_FINISHED,
    EVENT_DEMO_STARTED,
    EVENT_SIGNUP_VIEWED,
    SOURCE_DIRECT,
    FunnelDailyCount,
)
from binx_api.modules.funnel.source import normalize_source
from binx_api.modules.projects.models import Project
from binx_api.modules.users.models import ROLE_ADMIN, User


async def record_event(db: AsyncSession, event: str, source: str | None) -> None:
    statement = pg_insert(FunnelDailyCount).values(
        day=datetime.now(UTC).date(), event=event, source=normalize_source(source), count=1
    )
    await db.execute(
        statement.on_conflict_do_update(
            index_elements=["day", "event", "source"], set_={"count": FunnelDailyCount.count + 1}
        )
    )
    await db.commit()


def _prospects(since: datetime) -> list[ColumnElement[bool]]:
    """Accounts that signed up to try Binx. Leaves out the Binx team, client
    portal contacts, and teammates who only joined someone else's agency."""
    is_contact = exists().where(ClientContact.user_id == User.id)
    owns = exists().where(AgencyMember.user_id == User.id, AgencyMember.role == ROLE_OWNER)
    is_member = exists().where(AgencyMember.user_id == User.id)
    return [User.created_at >= since, User.role != ROLE_ADMIN, ~is_contact, or_(owns, ~is_member)]


def _in_owned_agency(model: type[AgencyClient] | type[ClientInvitation]) -> ColumnElement[bool]:
    return exists().where(
        AgencyMember.user_id == User.id,
        AgencyMember.role == ROLE_OWNER,
        model.agency_id == AgencyMember.agency_id,
    )


def _has_approval() -> ColumnElement[bool]:
    """A client approved a canvas card, in the portal or from a link."""
    return (
        exists()
        .where(
            AgencyMember.user_id == User.id,
            AgencyMember.role == ROLE_OWNER,
            Project.agency_id == AgencyMember.agency_id,
            ProjectBoard.project_id == Project.id,
            BoardItem.board_id == ProjectBoard.id,
            BoardItemVersion.item_id == BoardItem.id,
            BoardItemVersion.status == APPROVAL_APPROVED,
        )
        .correlate(User)
    )


async def funnel_report(db: AsyncSession, *, days: int) -> dict:
    now = datetime.now(UTC)
    # Whole days, so the account rows and the daily counters cover the same span.
    since = (now - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)

    async def users_where(*extra: ColumnElement[bool]) -> int:
        return await db.scalar(select(func.count()).select_from(User).where(*_prospects(since), *extra)) or 0

    view_rows = await db.execute(
        select(FunnelDailyCount.source, func.sum(FunnelDailyCount.count))
        .where(FunnelDailyCount.event == EVENT_SIGNUP_VIEWED, FunnelDailyCount.day >= since.date())
        .group_by(FunnelDailyCount.source)
    )
    views = {source: int(total) for source, total in view_rows.all()}

    demo_rows = await db.execute(
        select(FunnelDailyCount.event, func.sum(FunnelDailyCount.count))
        .where(
            FunnelDailyCount.event.in_([EVENT_DEMO_STARTED, EVENT_DEMO_FINISHED]),
            FunnelDailyCount.day >= since.date(),
        )
        .group_by(FunnelDailyCount.event)
    )
    demo = {event: int(total) for event, total in demo_rows.all()}

    source_label = func.coalesce(User.signup_source, SOURCE_DIRECT)
    signup_rows = await db.execute(select(source_label, func.count()).where(*_prospects(since)).group_by(source_label))
    signups = {source: int(total) for source, total in signup_rows.all()}

    owns_agency = exists().where(AgencyMember.user_id == User.id, AgencyMember.role == ROLE_OWNER)
    verified = User.is_verified.is_(True)
    steps = [
        ("signup_viewed", "Opened the signup page", sum(views.values())),
        ("signed_up", "Created an account", await users_where()),
        ("verified", "Verified their email", await users_where(verified)),
        ("agency_created", "Created an agency", await users_where(verified, owns_agency)),
        ("client_added", "Added a client", await users_where(verified, _in_owned_agency(AgencyClient))),
        (
            "client_invited",
            "Invited a client to the portal",
            await users_where(verified, _in_owned_agency(ClientInvitation)),
        ),
        ("client_approved", "Had a client approve something", await users_where(verified, _has_approval())),
    ]
    sources = [
        {"source": source, "views": views.get(source, 0), "signups": signups.get(source, 0)}
        for source in set(views) | set(signups)
    ]
    sources.sort(key=lambda row: (-row["signups"], -row["views"], row["source"]))
    return {
        "days": days,
        "demo_started": demo.get(EVENT_DEMO_STARTED, 0),
        "demo_finished": demo.get(EVENT_DEMO_FINISHED, 0),
        "steps": [{"key": key, "label": label, "count": count} for key, label, count in steps],
        "sources": sources,
    }
