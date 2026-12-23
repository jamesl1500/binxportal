"""Service layer for client access (see models.py for the life of an item).

Staff ask, the client grants access on the platform and says so, staff confirm
it works, and it's asked back when the work ends. The client is emailed once
per staff action, however many accounts it covers.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core import email as email_service
from binx_api.modules.activity import service as activity_service
from binx_api.modules.activity.models import CATEGORY_CLIENTS
from binx_api.modules.agencies.models import ROLE_ADMIN, ROLE_OWNER, Agency, AgencyClient, AgencyMember
from binx_api.modules.client_access.models import (
    ACCESS_CONFIRMED,
    ACCESS_REMOVED,
    ACCESS_REMOVING,
    ACCESS_REQUESTED,
    ACCESS_SHARED,
    LIVE_ACCESS,
    WAITING_ON_CLIENT,
    ClientAccessItem,
)
from binx_api.modules.client_access.platforms import PLATFORM_OTHER, PLATFORMS
from binx_api.modules.client_access.schemas import AccessItemInput
from binx_api.modules.client_portal import service as client_portal_service
from binx_api.modules.notifications import service as notifications_service
from binx_api.modules.notifications.models import CATEGORY_PROJECTS
from binx_api.modules.projects.models import STATUS_ARCHIVED, STATUS_COMPLETED, Project
from binx_api.modules.users.models import User

_NO_CONTACT = "This client has no portal contact yet. Invite one first."


def label(item: ClientAccessItem) -> str:
    return f"{item.name} ({item.account})" if item.account else item.name


def _staff_link(client_id: uuid.UUID) -> str:
    return f"/clients/{client_id}/access"


# ---- Reads -------------------------------------------------------------------


async def last_grant_details(db: AsyncSession, agency_id: uuid.UUID) -> dict[str, str]:
    """The detail this agency gave most recently for each platform."""
    rows = await db.execute(
        select(ClientAccessItem.platform, ClientAccessItem.grant_to)
        .where(ClientAccessItem.agency_id == agency_id, ClientAccessItem.platform != PLATFORM_OTHER)
        .ext(distinct_on(ClientAccessItem.platform))
        .order_by(ClientAccessItem.platform, ClientAccessItem.created_at.desc())
    )
    return dict(rows.all())


async def list_items(db: AsyncSession, client_id: uuid.UUID) -> list[ClientAccessItem]:
    rows = await db.execute(
        select(ClientAccessItem)
        .where(ClientAccessItem.client_id == client_id)
        .order_by(ClientAccessItem.created_at, ClientAccessItem.name, ClientAccessItem.id)
    )
    return list(rows.scalars().all())


async def people_names(db: AsyncSession, items: Iterable[ClientAccessItem]) -> dict[uuid.UUID, str]:
    ids = {uid for item in items for uid in (item.shared_by_id, item.confirmed_by_id) if uid is not None}
    if not ids:
        return {}
    rows = await db.execute(select(User.id, User.full_name).where(User.id.in_(ids)))
    return dict(rows.all())


async def get_item_or_404(db: AsyncSession, client_id: uuid.UUID, item_id: uuid.UUID) -> ClientAccessItem:
    item = (
        await db.execute(
            select(ClientAccessItem).where(ClientAccessItem.id == item_id, ClientAccessItem.client_id == client_id)
        )
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That account isn't on this client's list")
    return item


def _require_status(item: ClientAccessItem, allowed: Sequence[str], message: str) -> None:
    if item.status not in allowed:
        raise HTTPException(status.HTTP_409_CONFLICT, message)


# ---- Staff -------------------------------------------------------------------


async def request_access(
    db: AsyncSession, agency: Agency, client: AgencyClient, *, inputs: list[AccessItemInput], actor: User
) -> list[ClientAccessItem]:
    """Add accounts to the client's list and email their contact once. With
    no portal contact yet, the list simply waits for whoever joins first."""
    on_list = {
        (item.platform, item.name.casefold(), (item.account or "").casefold())
        for item in await list_items(db, client.id)
        if item.status != ACCESS_REMOVED
    }
    items: list[ClientAccessItem] = []
    for data in inputs:
        platform = PLATFORMS.get(data.platform)
        if platform is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown platform")
        name = data.name if platform.key == PLATFORM_OTHER else platform.name
        if not name:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Say which account you need access to")
        item = ClientAccessItem(
            agency_id=agency.id,
            client_id=client.id,
            created_by_id=actor.id,
            platform=platform.key,
            name=name,
            account=data.account or None,
            grant_to=data.grant_to,
            note=data.note or None,
            status=ACCESS_REQUESTED,
        )
        key = (item.platform, name.casefold(), (item.account or "").casefold())
        if key in on_list:
            raise HTTPException(status.HTTP_409_CONFLICT, f"{label(item)} is already on the list")
        on_list.add(key)
        items.append(item)
    db.add_all(items)
    await db.commit()

    names = [label(item) for item in items]
    await _log(db, client, "client_access_requested", f"asked {client.name} for access to {_summary(items)}", actor)
    contact = await client_portal_service.primary_contact_email(db, client.id)
    if contact:
        await email_service.send_access_requested_email(to=contact, agency_name=agency.name, accounts=names)
    return items


async def update_item(
    db: AsyncSession, item: ClientAccessItem, *, account: str | None, grant_to: str, note: str | None
) -> ClientAccessItem:
    # Once shared, these say what the client really did, so they stay put.
    _require_status(item, [ACCESS_REQUESTED], "Only a request the client hasn't finished can be edited")
    item.account = account or None
    item.grant_to = grant_to
    item.note = note or None
    await db.commit()
    return item


async def confirm_item(db: AsyncSession, item: ClientAccessItem, *, actor: User) -> ClientAccessItem:
    _require_status(item, [ACCESS_REQUESTED, ACCESS_SHARED], "This access is already confirmed or removed")
    item.status = ACCESS_CONFIRMED
    item.confirmed_at = datetime.now(UTC)
    item.confirmed_by_id = actor.id
    item.sent_back_note = None
    await db.commit()
    return item


async def send_back(db: AsyncSession, agency: Agency, item: ClientAccessItem, *, note: str) -> ClientAccessItem:
    """It doesn't work, or has stopped working: ask the client to try again."""
    _require_status(item, [ACCESS_SHARED, ACCESS_CONFIRMED], "The client hasn't shared this yet")
    item.status = ACCESS_REQUESTED
    item.sent_back_note = note
    item.shared_at = item.shared_by_id = None
    item.confirmed_at = item.confirmed_by_id = None
    await db.commit()
    contact = await client_portal_service.primary_contact_email(db, item.client_id)
    if contact:
        await email_service.send_access_sent_back_email(
            to=contact, agency_name=agency.name, account=label(item), note=note
        )
    return item


async def remind(db: AsyncSession, agency: Agency, client: AgencyClient) -> list[ClientAccessItem]:
    items = [item for item in await list_items(db, client.id) if item.status in WAITING_ON_CLIENT]
    if not items:
        raise HTTPException(status.HTTP_409_CONFLICT, "Nothing is waiting on this client")
    contact = await client_portal_service.primary_contact_email(db, client.id)
    if not contact:
        raise HTTPException(status.HTTP_409_CONFLICT, _NO_CONTACT)
    await email_service.send_access_reminder_email(
        to=contact,
        agency_name=agency.name,
        to_share=[label(item) for item in items if item.status == ACCESS_REQUESTED],
        to_remove=[label(item) for item in items if item.status == ACCESS_REMOVING],
    )
    now = datetime.now(UTC)
    for item in items:
        item.last_reminded_at = now
    await db.commit()
    return items


async def request_removal(
    db: AsyncSession, agency: Agency, client: AgencyClient, *, item_ids: list[uuid.UUID], actor: User
) -> None:
    wanted = set(item_ids)
    items = [item for item in await list_items(db, client.id) if item.id in wanted]
    if len(items) != len(wanted):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That account isn't on this client's list")
    for item in items:
        _require_status(item, [ACCESS_SHARED, ACCESS_CONFIRMED], f"{label(item)} isn't shared with you")
    contact = await client_portal_service.primary_contact_email(db, client.id)
    if not contact:
        raise HTTPException(status.HTTP_409_CONFLICT, _NO_CONTACT)
    for item in items:
        item.status = ACCESS_REMOVING
        item.last_reminded_at = None
    await db.commit()
    names = [label(item) for item in items]
    await _log(
        db,
        client,
        "client_access_removal_requested",
        f"asked {client.name} to remove access to {_summary(items)}",
        actor,
    )
    await email_service.send_access_removal_email(to=contact, agency_name=agency.name, accounts=names)


async def mark_removed(
    db: AsyncSession, client: AgencyClient, item: ClientAccessItem, *, actor: User, by_client: bool = False
) -> ClientAccessItem:
    _require_status(item, LIVE_ACCESS, "There's no access to remove")
    item.status = ACCESS_REMOVED
    item.removed_at = datetime.now(UTC)
    await db.commit()
    await _log(db, client, "client_access_removed", f"removed access to {item.name} for {client.name}", actor)
    if by_client:
        await _notify_requester(
            db,
            client,
            item,
            event_type="client_access_removed",
            title=f"{actor.full_name} removed your access to {item.name}",
            body=f"{client.name} no longer shares this account with you.",
        )
    return item


async def delete_item(db: AsyncSession, item: ClientAccessItem) -> None:
    # Deleting live access would lose the only record that it exists.
    _require_status(item, [ACCESS_REQUESTED, ACCESS_REMOVED], "Remove this access before deleting it from the list")
    await db.delete(item)
    await db.commit()


# ---- Client ------------------------------------------------------------------


async def mark_shared(
    db: AsyncSession, client: AgencyClient, item: ClientAccessItem, *, actor: User
) -> ClientAccessItem:
    _require_status(item, [ACCESS_REQUESTED], "This is already done")
    item.status = ACCESS_SHARED
    item.shared_at = datetime.now(UTC)
    item.shared_by_id = actor.id
    item.sent_back_note = None
    await db.commit()
    await _log(db, client, "client_access_shared", f"shared access to {item.name} for {client.name}", actor)
    await _notify_requester(
        db,
        client,
        item,
        event_type="client_access_shared",
        title=f"{actor.full_name} shared {item.name} with you",
        body=f"Check that you can get into it, then confirm it for {client.name}.",
    )
    return item


# ---- When the work ends --------------------------------------------------------


async def remind_staff_when_work_ends(db: AsyncSession, agency_id: uuid.UUID, client_id: uuid.UUID) -> None:
    """A project just ended. If it was the client's last open one and they
    still share accounts, tell the people who can ask for those back. Staff
    decide, because the client may be staying on. Whoever closed the project
    is told too: in a small agency there's nobody else."""
    live = [item for item in await list_items(db, client_id) if item.status in (ACCESS_SHARED, ACCESS_CONFIRMED)]
    if not live:
        return
    still_open = await db.scalar(
        select(func.count())
        .select_from(Project)
        .where(Project.client_id == client_id, Project.status.not_in([STATUS_COMPLETED, STATUS_ARCHIVED]))
    )
    client = await db.get(AgencyClient, client_id)
    if still_open or client is None:
        return
    count = len(live)
    await notifications_service.notify_many(
        db,
        user_ids=await _staff_ids(db, agency_id, live),
        category=CATEGORY_PROJECTS,
        event_type="client_access_review",
        title=f"{client.name} still shares {count} account{'' if count == 1 else 's'} with you",
        body="They have no open projects now. If the work is finished, ask them to remove your access.",
        link=_staff_link(client_id),
        agency_id=agency_id,
    )


# ---- Helpers -------------------------------------------------------------------


def _summary(items: list[ClientAccessItem]) -> str:
    """For the activity log: two or three names, then a count."""
    names = [item.name for item in items]
    if len(names) > 3:
        names = [*names[:2], f"{len(names) - 2} more"]
    return email_service.join_names(names)


async def _staff_ids(db: AsyncSession, agency_id: uuid.UUID, items: Iterable[ClientAccessItem]) -> list[uuid.UUID]:
    """Whoever asked for these (while still on the team), plus owners and admins."""
    askers = {item.created_by_id for item in items}
    rows = await db.execute(select(AgencyMember.user_id, AgencyMember.role).where(AgencyMember.agency_id == agency_id))
    return [uid for uid, role in rows.all() if uid in askers or role in (ROLE_OWNER, ROLE_ADMIN)]


async def _notify_requester(
    db: AsyncSession, client: AgencyClient, item: ClientAccessItem, *, event_type: str, title: str, body: str
) -> None:
    staff = await _staff_ids(db, client.agency_id, [item])
    # Just the person who asked, unless they've left.
    recipients = [item.created_by_id] if item.created_by_id in staff else staff
    await notifications_service.notify_many(
        db,
        user_ids=[uid for uid in recipients if uid is not None],
        category=CATEGORY_PROJECTS,
        event_type=event_type,
        title=title[:255],
        body=body,
        link=_staff_link(client.id),
        agency_id=client.agency_id,
    )


async def _log(db: AsyncSession, client: AgencyClient, event_type: str, did: str, actor: User) -> None:
    await activity_service.log_agency_activity(
        db,
        client.agency_id,
        category=CATEGORY_CLIENTS,
        event_type=event_type,
        summary=f"{actor.full_name} {did}"[:500],
        actor=actor,
        target_type="client",
        target_id=client.id,
        target_name=client.name,
    )
