"""Approval links: a client signs off a card (or a whole column) from a link,
without a portal account.

The link's token is the only credential, like a proposal's share link, and
it's stored in the clear for the same reason: staff copy the same link again
from the card. It opens one card or column and nothing else on the board, and
only what's been sent for review: a card whose request was withdrawn, or that
was edited since, drops off the page.

Each decision names the version the visitor was looking at, so nobody can
approve something that changed while the page was open. The name is typed by
the visitor and never checked, so it's recorded as "Jane Doe (by link)".
"""

from __future__ import annotations

import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core.config import get_settings
from binx_api.core.errors import Conflict, NotFound
from binx_api.modules.agencies.models import Agency
from binx_api.modules.boards import service
from binx_api.modules.boards.models import (
    APPROVABLE_TYPES,
    APPROVAL_APPROVED,
    APPROVAL_PENDING,
    ITEM_COLUMN,
    ApprovalLink,
    BoardItem,
    BoardItemVersion,
    ProjectBoard,
)
from binx_api.modules.projects.models import Project
from binx_api.modules.users.models import User

settings = get_settings()

LINK_TTL = timedelta(days=30)
_GONE = "This approval link isn't available. Ask the studio that sent it for a new one."


def link_url(link: ApprovalLink) -> str:
    return f"{settings.frontend_url}/approvals/public?token={link.token}"


async def _targets(db: AsyncSession, item: BoardItem) -> list[BoardItem]:
    if item.type != ITEM_COLUMN:
        return [item]
    result = await db.execute(select(BoardItem).where(BoardItem.parent_id == item.id).order_by(BoardItem.position))
    return [child for child in result.scalars().all() if child.type in APPROVABLE_TYPES]


async def create_link(db: AsyncSession, item: BoardItem, project: Project, *, actor: User) -> ApprovalLink:
    """The card's link, sending it for review first if it isn't already out.
    Asking again returns the same link with a fresh 30 days. A yes is never
    reopened from here: staff also open the link just to copy it or turn it
    off, so asking again about approved work takes its own button."""
    settled = {APPROVAL_PENDING, APPROVAL_APPROVED}
    if not any(target.approval_status in settled for target in await _targets(db, item)):
        item = await service.request_approval(db, item, project, actor=actor)

    expires_at = datetime.now(UTC) + LINK_TTL
    link = await db.scalar(select(ApprovalLink).where(ApprovalLink.item_id == item.id))
    if link is None:
        link = ApprovalLink(item_id=item.id, token=secrets.token_urlsafe(32), expires_at=expires_at)
        db.add(link)
    else:
        link.expires_at = expires_at
    await db.commit()
    await db.refresh(link)
    return link


async def delete_link(db: AsyncSession, item: BoardItem) -> None:
    """Turns the link off for good. The next one has a new address."""
    link = await db.scalar(select(ApprovalLink).where(ApprovalLink.item_id == item.id))
    if link is not None:
        await db.delete(link)
        await db.commit()


async def get_public(db: AsyncSession, token: str) -> tuple[ApprovalLink, BoardItem, Project, Agency]:
    row = (
        await db.execute(
            select(ApprovalLink, BoardItem, Project, Agency)
            .join(BoardItem, BoardItem.id == ApprovalLink.item_id)
            .join(ProjectBoard, ProjectBoard.id == BoardItem.board_id)
            .join(Project, Project.id == ProjectBoard.project_id)
            .join(Agency, Agency.id == Project.agency_id)
            .where(
                ApprovalLink.token == token,
                ApprovalLink.expires_at > datetime.now(UTC),
                Agency.deletion_scheduled_for.is_(None),
            )
        )
    ).one_or_none()
    if row is None:
        raise NotFound(_GONE)
    link, item, project, agency = row
    return link, item, project, agency


async def public_cards(db: AsyncSession, item: BoardItem) -> list[tuple[BoardItem, BoardItemVersion]]:
    """The cards out for review (or already decided), each with the pinned
    version being asked about, never the live card."""
    shown = [target for target in await _targets(db, item) if target.approval_status is not None]
    if not shown:
        return []
    result = await db.execute(select(BoardItemVersion).where(BoardItemVersion.item_id.in_([card.id for card in shown])))
    versions = {(version.item_id, version.version_number): version for version in result.scalars().all()}
    return [
        (card, versions[(card.id, card.version_number)])
        for card in shown
        if card.version_number is not None and (card.id, card.version_number) in versions
    ]


async def decide(
    db: AsyncSession,
    item: BoardItem,
    project: Project,
    *,
    name: str,
    decision: str,
    note: str | None,
    versions: dict[uuid.UUID, int],
) -> None:
    """Records the visitor's answer on exactly the cards and versions they
    saw. All or nothing: if any has moved on, they're asked to look again."""
    allowed = {card.id for card in await _targets(db, item)}
    if not versions or not set(versions) <= allowed:
        raise NotFound(_GONE)
    # Locked, so two people with the link can't both answer the same card.
    result = await db.execute(
        select(BoardItem)
        .where(BoardItem.id.in_(versions))
        .order_by(BoardItem.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    cards = list(result.scalars().all())
    if len(cards) != len(versions) or any(
        card.approval_status != APPROVAL_PENDING or card.version_number != versions[card.id] for card in cards
    ):
        await db.rollback()
        raise Conflict("This changed since you opened it. Reload the page to see the latest.")
    await service.apply_decision(
        db, item, project, cards, decision=decision, note=note, decider=None, decider_name=f"{name} (by link)"
    )
