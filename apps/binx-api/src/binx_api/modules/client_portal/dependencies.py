import uuid
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core.dependencies import CurrentUser, DbSession
from binx_api.modules.agencies.models import Agency, AgencyClient, AgencyMember
from binx_api.modules.client_portal import service
from binx_api.modules.client_portal.models import ClientContact
from binx_api.modules.users.models import User

# What require_client_contact resolves to: the caller's active portal
# membership. The skeleton is single-client-per-session — it picks the first
# ClientContact; /portal/context returns the full list for a future switcher.
# The contact is None only in a staff preview of a client with no contact
# picked (see PortalPreview).
PortalMembership = tuple[Agency, AgencyClient, ClientContact | None]

# ---- Staff preview ("View portal as client") ---------------------------
# A staff member of the client's agency can read the portal as one of that
# client's contacts sees it, or as a newly invited contact would (no contact
# picked). binx-web sends this header from its httpOnly preview cookie, on
# every /portal/* call — see lib/portal-preview.ts. Value: "<client_id>" or
# "<client_id>:<contact_id>".
PREVIEW_HEADER = "X-Binx-Portal-Preview"

PREVIEW_READ_ONLY_MESSAGE = (
    "You're previewing the portal, so this is turned off. Your client can do it when they sign in."
)

# Non-GET portal endpoints a preview may still call, because the portal UI
# calls them on its own while someone just looks around. Their handlers make
# them no-ops in a preview. Everything else that writes is refused, so a new
# write endpoint is read-only in a preview without anyone remembering to.
PREVIEW_NOOP_ROUTES = frozenset({"mark_read"})


@dataclass(frozen=True)
class PortalPreview:
    """A staff member reading the portal as ``contact`` (None = a newly
    invited contact) of ``client``."""

    staff_user: User
    agency: Agency
    client: AgencyClient
    contact: ClientContact | None
    # The contact's own account: whose threads, unread counts and reactions
    # the preview shows. None alongside contact=None.
    contact_user: User | None


def _parse_preview_header(raw: str) -> tuple[uuid.UUID, uuid.UUID | None]:
    client_part, _, contact_part = raw.strip().partition(":")
    try:
        return uuid.UUID(client_part), (uuid.UUID(contact_part) if contact_part else None)
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid portal preview") from None


async def load_preview(
    db: AsyncSession, staff_user: User, client_id: uuid.UUID, contact_id: uuid.UUID | None
) -> PortalPreview:
    """Resolve a preview for ``staff_user``, who must be a member (any role)
    of the client's agency. 404 for anyone else, the same as the staff API
    answers for another agency's client, so the header can't probe for one."""
    row = (
        await db.execute(
            select(Agency, AgencyClient)
            .join(AgencyClient, AgencyClient.agency_id == Agency.id)
            .join(AgencyMember, AgencyMember.agency_id == Agency.id)
            .where(AgencyClient.id == client_id, AgencyMember.user_id == staff_user.id)
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Client not found")
    agency, client = row
    if agency.deletion_scheduled_for is not None:
        # Its clients can't open the portal either (get_portal_memberships).
        raise HTTPException(status.HTTP_423_LOCKED, "This client portal is currently unavailable")

    contact: ClientContact | None = None
    contact_user: User | None = None
    if contact_id is not None:
        contact = await service.get_contact_or_404(db, client.id, contact_id)
        contact_user = await db.get(User, contact.user_id)
    return PortalPreview(
        staff_user=staff_user, agency=agency, client=client, contact=contact, contact_user=contact_user
    )


async def get_portal_preview(request: Request, db: DbSession, current_user: CurrentUser) -> PortalPreview | None:
    """The request's staff preview, or None for an ordinary portal request.
    Cached on request.state: several dependencies of one request ask."""
    if hasattr(request.state, "portal_preview"):
        return request.state.portal_preview
    raw = request.headers.get(PREVIEW_HEADER)
    preview = None
    if raw:
        client_id, contact_id = _parse_preview_header(raw)
        preview = await load_preview(db, current_user, client_id, contact_id)
    request.state.portal_preview = preview
    return preview


OptionalPortalPreview = Annotated[PortalPreview | None, Depends(get_portal_preview)]


def _refuse_preview_writes(request: Request) -> None:
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    route = request.scope.get("route")
    if getattr(route, "name", None) in PREVIEW_NOOP_ROUTES:
        return
    raise HTTPException(status.HTTP_403_FORBIDDEN, PREVIEW_READ_ONLY_MESSAGE)


async def require_client_contact(
    request: Request, db: DbSession, current_user: CurrentUser, preview: OptionalPortalPreview
) -> PortalMembership:
    """Gates every `/portal/*` endpoint. 403 (not 404) for a signed-in user
    who simply isn't a client contact — the portal's existence isn't secret,
    unlike a specific agency's. A staff preview answers as its client, and
    read-only."""
    if preview is not None:
        _refuse_preview_writes(request)
        return preview.agency, preview.client, preview.contact
    memberships = await service.get_portal_memberships(db, current_user)
    if not memberships:
        await service.raise_if_portal_is_on_hold(db, current_user)
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This account has no client portal access")
    return memberships[0]


PortalContext = Annotated[PortalMembership, Depends(require_client_contact)]


async def get_portal_viewer(
    current_user: CurrentUser, preview: OptionalPortalPreview, _membership: PortalContext
) -> User | None:
    """Whose portal this is: the signed-in contact, or in a preview the
    contact being previewed. None only for a preview as a newly invited
    contact, who has no account yet. Use it (not CurrentUser) for anything a
    read shows per person — threads, unread counts, "my" reactions."""
    if preview is not None:
        return preview.contact_user
    return current_user


PortalViewer = Annotated[User | None, Depends(get_portal_viewer)]
