import uuid
from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, File, Form, Query, Request, UploadFile, status
from fastapi.exceptions import HTTPException

from binx_api.core import storage
from binx_api.core.dependencies import CurrentUser, DbSession
from binx_api.core.email import send_client_invitation_email
from binx_api.core.rate_limit import client_ip, client_user_agent, limiter
from binx_api.modules.boards import service as boards_service
from binx_api.modules.boards.models import AUTHOR_CLIENT, DEFAULT_NOTE_WIDTH, ITEM_FILE, ITEM_IMAGE
from binx_api.modules.boards.schemas import (
    BoardApprovalDecision,
    BoardCommentCreate,
    BoardCommentRead,
    BoardItemCreate,
    BoardItemRead,
    BoardItemUpdate,
    BoardItemVersionRead,
    BoardReactionsRead,
    BoardReactionToggle,
    BoardRead,
)
from binx_api.modules.client_access import service as client_access_service
from binx_api.modules.client_access.router import portal_items_read
from binx_api.modules.client_access.schemas import PortalAccessItemRead
from binx_api.modules.client_portal import service
from binx_api.modules.client_portal.dependencies import (
    OptionalPortalPreview,
    PortalContext,
    PortalPreview,
    PortalViewer,
    load_preview,
)
from binx_api.modules.client_portal.schemas import (
    ClientInvitationAccept,
    ClientInvitationPreview,
    ClientInvitationResendRequest,
    ClientInvitationResendResponse,
    PortalAgencyMatch,
    PortalAgencyRead,
    PortalClientRead,
    PortalContactRead,
    PortalContextRead,
    PortalMembershipRead,
    PortalPendingKickoffRead,
    PortalPreviewContactRead,
    PortalPreviewOptionsRead,
    PortalPreviewRead,
    PortalPreviewStart,
    PortalPreviewStartRead,
    PortalProjectDetailRead,
    PortalProjectRead,
    PortalTaskListRead,
    PortalTeamMemberRead,
)
from binx_api.modules.contracts import service as contracts_service
from binx_api.modules.contracts import signing as contracts_signing
from binx_api.modules.contracts.router import _detail_read as _contract_detail_read
from binx_api.modules.contracts.router import _names as _contract_names
from binx_api.modules.contracts.router import _read as _contract_read
from binx_api.modules.contracts.router import attachment_download as _contract_attachment_download
from binx_api.modules.contracts.router import certificate_pdf_response as _contract_certificate_pdf
from binx_api.modules.contracts.schemas import (
    ContractCertificateRead,
    ContractDeclineRequest,
    ContractDetailRead,
    ContractRead,
    PortalContractSignRequest,
)
from binx_api.modules.invoicing import service as invoicing_service
from binx_api.modules.invoicing.router import _detail_read, _invoice_read
from binx_api.modules.invoicing.schemas import (
    CheckoutConfirmRead,
    CheckoutConfirmRequest,
    CheckoutSessionRead,
    InvoiceDetailRead,
    InvoiceRead,
)
from binx_api.modules.kickoffs import service as kickoffs_service
from binx_api.modules.kickoffs.models import STATUS_DRAFT as KICKOFF_STATUS_DRAFT
from binx_api.modules.kickoffs.router import _detail_read as _kickoff_detail_read
from binx_api.modules.kickoffs.schemas import (
    KickoffAnswersSubmit,
    KickoffDetailRead,
    KickoffFileUploadRead,
)
from binx_api.modules.meetings import service as meetings_service
from binx_api.modules.meetings.models import CREATED_BY_CLIENT
from binx_api.modules.meetings.router import _meeting_read
from binx_api.modules.meetings.schemas import MeetingRead, PortalMeetingCreate, PortalMeetingSettingsRead, SlotRead
from binx_api.modules.messaging import service as messaging_service
from binx_api.modules.messaging.models import SENDER_CLIENT
from binx_api.modules.messaging.schemas import ConversationDetailRead, ConversationRead, MessageRead
from binx_api.modules.projects import service as projects_service
from binx_api.modules.proposals import completion as proposals_completion
from binx_api.modules.proposals import service as proposals_service
from binx_api.modules.proposals import signing as proposals_signing
from binx_api.modules.proposals.router import _detail_read as _proposal_detail_read
from binx_api.modules.proposals.router import _names as _proposal_names
from binx_api.modules.proposals.router import _read as _proposal_read
from binx_api.modules.proposals.router import attachment_download as _proposal_attachment_download
from binx_api.modules.proposals.router import certificate_pdf_response as _proposal_certificate_pdf
from binx_api.modules.proposals.schemas import (
    PortalProposalSignRequest,
    ProposalCertificateRead,
    ProposalDeclineRequest,
    ProposalDetailRead,
    ProposalOptionsRequest,
    ProposalRead,
)

router = APIRouter(prefix="/portal", tags=["client-portal"])

_PAYABLE_STATUSES = {"sent", "overdue", "partial"}


# ---- Invitation preview / accept (no ClientContact required yet) --------


# Unauthenticated, like the invitation preview below: someone looking for
# their invitation has no account yet. binx-web calls this server-side and
# forwards the visitor's IP (core/rate_limit.py::client_ip), so the limit is
# per visitor once PROXY_SHARED_SECRET is set — shared by everyone until then.
@router.get("/agencies/search", response_model=list[PortalAgencyMatch])
@limiter.limit("120/minute")
async def search_agencies(
    request: Request, db: DbSession, q: Annotated[str, Query(max_length=100)] = ""
) -> list[PortalAgencyMatch]:
    agencies = await service.search_agencies_by_name(db, q)
    return [PortalAgencyMatch(id=agency.id, name=agency.name) for agency in agencies]


# Self-service "send me my invitation again". Unauthenticated (the invitee
# has no account yet) and answers the same whether or not anything matched,
# so it never confirms that an address was invited by an agency. The email
# only ever goes to the address on the invitation itself.
@router.post("/invitations/resend", response_model=ClientInvitationResendResponse)
@limiter.limit("30/hour")
async def resend_invitation(
    request: Request, db: DbSession, data: ClientInvitationResendRequest
) -> ClientInvitationResendResponse:
    reissued = await service.reissue_active_invitations(
        db, email=data.email, agency_name=data.agency_name, agency_id=data.agency_id
    )
    for invitation, agency, client, inviter, raw_token in reissued:
        await send_client_invitation_email(
            to=invitation.email,
            agency_name=agency.name,
            client_name=client.name,
            inviter_name=inviter.full_name,
            token=raw_token,
        )
    return ClientInvitationResendResponse(
        message="If that agency has an active invitation for this email, we've sent it again. Check your inbox."
    )


@router.get("/invitations/preview", response_model=ClientInvitationPreview)
async def preview_invitation(db: DbSession, token: str) -> ClientInvitationPreview:
    invitation, agency, client, inviter = await service.preview_client_invitation(db, token)
    return ClientInvitationPreview(
        agency_name=agency.name,
        client_name=client.name,
        invited_by_name=inviter.full_name,
        email=invitation.email,
    )


@router.post("/invitations/accept", response_model=PortalContextRead)
async def accept_invitation(
    db: DbSession, current_user: CurrentUser, data: ClientInvitationAccept
) -> PortalContextRead:
    await service.accept_client_invitation(db, data.token, accepting_user=current_user)
    return await _context(db, current_user)


# ---- Context ----------------------------------------------------------


async def _context(db: DbSession, user: CurrentUser, preview: PortalPreview | None = None) -> PortalContextRead:
    if preview is not None:
        memberships = [(preview.agency, preview.client, preview.contact)]
    else:
        memberships = await service.get_portal_memberships(db, user)
    if not memberships:
        await service.raise_no_portal_access(db, user)
    agency, client, contact = memberships[0]
    # Each agency's and client's branding read once: the active membership
    # is also the first entry in the list, and one agency can appear for
    # several clients. Every portal page load reads this.
    agency_reads: dict[uuid.UUID, PortalAgencyRead] = {}
    client_reads: dict[uuid.UUID, PortalClientRead] = {}
    for ag, cl, _c in memberships:
        if ag.id not in agency_reads:
            agency_reads[ag.id] = await service.portal_agency_read(db, ag)
        if cl.id not in client_reads:
            client_reads[cl.id] = await service.portal_client_read(db, cl)
    membership_reads = [
        PortalMembershipRead(agency=agency_reads[ag.id], client=client_reads[cl.id]) for ag, cl, _c in memberships
    ]
    if preview is None:
        contact_read = _contact_read(contact, user)
        preview_read = None
    else:
        contact_read = _preview_contact_read(preview)
        preview_read = PortalPreviewRead(
            contact_id=contact.id if contact else None,
            staff_name=preview.staff_user.full_name,
            dismissed_popups=(
                await service.portal_dismissed_popups(db, preview.contact_user.id) if preview.contact_user else []
            ),
        )
    return PortalContextRead(
        agency=agency_reads[agency.id],
        client=client_reads[client.id],
        contact=contact_read,
        memberships=membership_reads,
        preview=preview_read,
    )


def _contact_read(contact, user) -> PortalContactRead:
    return PortalContactRead(
        id=contact.id,
        user_id=user.id,
        full_name=user.full_name,
        email=user.email,
        title=contact.title,
        is_primary=contact.is_primary,
    )


def _preview_contact_read(preview: PortalPreview) -> PortalContactRead:
    if preview.contact is not None and preview.contact_user is not None:
        return _contact_read(preview.contact, preview.contact_user)
    # A newly invited contact: no account yet, so stand-in ids (the same nil
    # id messaging uses for them) and the client's own contact name.
    return PortalContactRead(
        id=messaging_service.NEW_CONTACT_VIEWER_ID,
        user_id=messaging_service.NEW_CONTACT_VIEWER_ID,
        full_name=preview.client.primary_contact_name or preview.client.name,
        email=None,
        title=None,
        is_primary=False,
    )


@router.get("/context", response_model=PortalContextRead)
async def read_context(db: DbSession, current_user: CurrentUser, preview: OptionalPortalPreview) -> PortalContextRead:
    # No PortalContext dependency: _context loads the memberships itself
    # (and 403s without any), so depending on it would query them twice.
    return await _context(db, current_user, preview)


# ---- Staff preview ("View portal as client") ---------------------------
# Who a staff member can preview a client's portal as. Any role in the
# client's agency; the preview itself is the X-Binx-Portal-Preview header on
# the ordinary /portal/* reads (see dependencies.py).


async def _preview_options(db, current_user, client_id: uuid.UUID):
    preview = await load_preview(db, current_user, client_id, None)
    contacts = await service.list_client_contacts(db, client_id)
    default = service.default_preview_contact(contacts)
    # Primary first, then in the order they joined.
    ordered = sorted(contacts, key=lambda pair: not pair[0].is_primary)
    options = PortalPreviewOptionsRead(
        client_id=preview.client.id,
        client_name=preview.client.name,
        default_contact_id=default.id if default else None,
        contacts=[
            PortalPreviewContactRead(
                id=contact.id,
                full_name=user.full_name,
                email=user.email,
                title=contact.title,
                is_primary=contact.is_primary,
            )
            for contact, user in ordered
        ],
    )
    return preview, contacts, options


@router.get("/preview/clients/{client_id}", response_model=PortalPreviewOptionsRead)
async def read_preview_options(
    db: DbSession, current_user: CurrentUser, client_id: uuid.UUID
) -> PortalPreviewOptionsRead:
    _preview, _contacts, options = await _preview_options(db, current_user, client_id)
    return options


@router.post("/preview/clients/{client_id}/start", response_model=PortalPreviewStartRead)
async def start_preview(
    db: DbSession, current_user: CurrentUser, client_id: uuid.UUID, data: PortalPreviewStart
) -> PortalPreviewStartRead:
    """Begin (or switch) a preview: settles who it's as and records it in
    the agency's activity log. binx-web's /portal/preview/start calls this
    before it sets the preview cookie, so no preview goes unrecorded."""
    preview, contacts, options = await _preview_options(db, current_user, client_id)
    by_id = {contact.id: (contact, user) for contact, user in contacts}
    if data.as_new_contact:
        chosen = None
    elif data.contact_id in by_id:
        chosen = by_id[data.contact_id]
    else:
        default_id = options.default_contact_id
        chosen = by_id[default_id] if default_id else None
    await service.log_portal_preview(
        db,
        staff_user=current_user,
        agency=preview.agency,
        client=preview.client,
        contact_user=chosen[1] if chosen else None,
    )
    return PortalPreviewStartRead(**options.model_dump(), contact_id=chosen[0].id if chosen else None)


# ---- Projects + progress --------------------------------------------


def _project_read(project, progress) -> PortalProjectRead:
    return PortalProjectRead(
        id=project.id,
        name=project.name,
        status=project.status,
        description=project.description,
        start_date=project.start_date,
        due_date=project.due_date,
        progress=progress,
    )


@router.get("/projects", response_model=list[PortalProjectRead])
async def list_projects(db: DbSession, membership: PortalContext) -> list[PortalProjectRead]:
    _agency, client, _contact = membership
    rows = await service.list_portal_projects(db, client.id)
    return [_project_read(project, progress) for project, progress in rows]


@router.get("/projects/{project_id}", response_model=PortalProjectDetailRead)
async def read_project(db: DbSession, membership: PortalContext, project_id: uuid.UUID) -> PortalProjectDetailRead:
    _agency, client, _contact = membership
    project = await service.get_portal_project_or_404(db, client.id, project_id)
    progress, columns = await service.portal_project_detail(db, project)
    return PortalProjectDetailRead(**_project_read(project, progress).model_dump(), columns=columns)


def _viewer_id(viewer) -> uuid.UUID:
    """The id per-person flags ("my reaction") are worked out for — the nil
    stand-in for a preview as a new contact, who has reacted to nothing."""
    return viewer.id if viewer is not None else messaging_service.NEW_CONTACT_VIEWER_ID


# ---- Task board (read-only) -----------------------------------------
# The same columns/tasks the agency team works in on /projects/.../board,
# trimmed to what a client should see — see portal_task_board's docstring.


@router.get("/projects/{project_id}/board", response_model=list[PortalTaskListRead])
async def read_task_board(db: DbSession, membership: PortalContext, project_id: uuid.UUID) -> list[PortalTaskListRead]:
    _agency, client, _contact = membership
    project = await service.get_portal_project_or_404(db, client.id, project_id)
    return await service.portal_task_board(db, project.id)


# ---- My Team ----------------------------------------------------------
# The agency people assigned to this client's projects, with the contact
# details each has chosen to share — see service.list_portal_team.


@router.get("/team", response_model=list[PortalTeamMemberRead])
async def list_team(db: DbSession, membership: PortalContext) -> list[PortalTeamMemberRead]:
    agency, client, _contact = membership
    return await service.list_portal_team(db, agency.id, client.id)


@router.get("/team/{user_id}/avatar")
async def download_team_member_avatar(db: DbSession, membership: PortalContext, user_id: uuid.UUID):
    agency, client, _contact = membership
    path, mime_type = await service.get_portal_team_avatar_or_404(db, agency.id, client.id, user_id)
    return await storage.response(path, media_type=mime_type or "image/png")


# ---- Collaboration canvas ------------------------------------------
# The same board the agency team edits at /agencies/.../projects/.../board —
# clients get full collaboration (add / move / edit / delete any card). All
# mutations go through boards/service.py, which broadcasts to the team + every
# portal contact over the shared websocket.


async def _portal_project_and_board(db, client_id: uuid.UUID, project_id: uuid.UUID, board_id: uuid.UUID | None = None):
    project = await service.get_portal_project_or_404(db, client_id, project_id)
    board = await boards_service.resolve_board(db, project, board_id)
    return project, board


@router.get("/projects/{project_id}/canvas", response_model=BoardRead)
async def read_board(
    db: DbSession,
    viewer: PortalViewer,
    membership: PortalContext,
    project_id: uuid.UUID,
    board_id: uuid.UUID | None = None,
) -> BoardRead:
    _agency, client, _contact = membership
    project, board = await _portal_project_and_board(db, client.id, project_id, board_id)
    # To-do rows are shown read-only and without assignees (internal staff).
    return BoardRead(**await boards_service.board_read(db, project, board, _viewer_id(viewer), include_assignee=False))


@router.post("/projects/{project_id}/canvas/items", response_model=BoardItemRead, status_code=status.HTTP_201_CREATED)
async def create_board_item(
    db: DbSession, current_user: CurrentUser, membership: PortalContext, project_id: uuid.UUID, data: BoardItemCreate
) -> BoardItemRead:
    _agency, client, _contact = membership
    project, board = await _portal_project_and_board(db, client.id, project_id, data.board_id)
    item = await boards_service.create_item(
        db,
        board,
        project,
        actor=current_user,
        author_kind=AUTHOR_CLIENT,
        type_=data.type,
        x=data.x,
        y=data.y,
        width=data.width,
        height=data.height,
        content=data.content,
        color=data.color,
        parent_id=data.parent_id,
        position=data.position,
    )
    return BoardItemRead(**await boards_service.item_read(db, item, current_user.id))


@router.patch("/projects/{project_id}/canvas/items/{item_id}", response_model=BoardItemRead)
async def update_board_item(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    item_id: uuid.UUID,
    data: BoardItemUpdate,
) -> BoardItemRead:
    _agency, client, _contact = membership
    project, item = await _portal_item(db, client.id, project_id, item_id)
    item = await boards_service.update_item(
        db,
        item,
        project,
        x=data.x,
        y=data.y,
        width=data.width,
        height=data.height,
        z=data.z,
        content=data.content,
        color=data.color,
        clear_color=data.clear_color,
        parent_id=data.parent_id,
        clear_parent=data.clear_parent,
        position=data.position,
        board_id=data.board_id,
    )
    return BoardItemRead(**await boards_service.item_read(db, item, current_user.id))


@router.delete("/projects/{project_id}/canvas/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_board_item(
    db: DbSession, membership: PortalContext, project_id: uuid.UUID, item_id: uuid.UUID
) -> None:
    _agency, client, _contact = membership
    project, item = await _portal_item(db, client.id, project_id, item_id)
    await boards_service.delete_item(db, item, project)


@router.post("/projects/{project_id}/canvas/images", response_model=BoardItemRead, status_code=status.HTTP_201_CREATED)
async def upload_board_image(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    file: Annotated[UploadFile, File()],
    x: float = 0.0,
    y: float = 0.0,
    width: float | None = None,
    height: float | None = None,
    board_id: uuid.UUID | None = None,
    parent_id: uuid.UUID | None = None,
) -> BoardItemRead:
    _agency, client, _contact = membership
    project, board = await _portal_project_and_board(db, client.id, project_id, board_id)
    stored = await boards_service.save_board_image(
        db,
        project,
        uploaded_by=current_user,
        file_name=file.filename or "image",
        content=await file.read(),
        mime_type=file.content_type or "application/octet-stream",
        from_client=True,
    )
    item = await boards_service.create_item(
        db,
        board,
        project,
        actor=current_user,
        author_kind=AUTHOR_CLIENT,
        type_=ITEM_IMAGE,
        x=x,
        y=y,
        width=width,
        height=height,
        content=boards_service.file_card_content(stored),
        color=None,
        parent_id=parent_id,
    )
    return BoardItemRead(**await boards_service.item_read(db, item, current_user.id))


@router.post("/projects/{project_id}/canvas/files", response_model=BoardItemRead, status_code=status.HTTP_201_CREATED)
async def upload_board_file(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    file: Annotated[UploadFile, File()],
    x: float = 0.0,
    y: float = 0.0,
    board_id: uuid.UUID | None = None,
    parent_id: uuid.UUID | None = None,
) -> BoardItemRead:
    _agency, client, _contact = membership
    project, board = await _portal_project_and_board(db, client.id, project_id, board_id)
    stored = await boards_service.save_board_file(
        db,
        project,
        uploaded_by=current_user,
        file_name=file.filename or "file",
        content=await file.read(),
        mime_type=file.content_type or "application/octet-stream",
        from_client=True,
    )
    item = await boards_service.create_item(
        db,
        board,
        project,
        actor=current_user,
        author_kind=AUTHOR_CLIENT,
        type_=ITEM_FILE,
        x=x,
        y=y,
        width=DEFAULT_NOTE_WIDTH + 20,
        height=72.0,
        content=boards_service.file_card_content(stored),
        color=None,
        parent_id=parent_id,
    )
    return BoardItemRead(**await boards_service.item_read(db, item, current_user.id))


@router.get("/projects/{project_id}/canvas/images/{file_id}")
async def download_board_image(db: DbSession, membership: PortalContext, project_id: uuid.UUID, file_id: uuid.UUID):
    _agency, client, _contact = membership
    project = await service.get_portal_project_or_404(db, client.id, project_id)
    file_record = await projects_service.get_project_file_or_404(db, project.id, file_id)
    return await storage.response(
        file_record.storage_path, filename=file_record.file_name, media_type=file_record.mime_type
    )


@router.get("/logo")
async def download_portal_logo(db: DbSession, membership: PortalContext):
    agency, client, _contact = membership
    resolved = await service.portal_logo_path(db, agency, client)
    if resolved is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No logo set")
    path, mime_type = resolved
    return await storage.response(path, media_type=mime_type)


async def _portal_item(db, client_id: uuid.UUID, project_id: uuid.UUID, item_id: uuid.UUID):
    project = await service.get_portal_project_or_404(db, client_id, project_id)
    return project, await boards_service.get_project_item_or_404(db, project, item_id)


@router.post("/projects/{project_id}/canvas/items/{item_id}/reactions", response_model=BoardReactionsRead)
async def toggle_board_reaction(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    item_id: uuid.UUID,
    data: BoardReactionToggle,
) -> BoardReactionsRead:
    _agency, client, _contact = membership
    project, item = await _portal_item(db, client.id, project_id, item_id)
    await boards_service.toggle_reaction(db, item, project, user=current_user, kind=data.kind)
    meta = (await boards_service.item_meta(db, [item.id], current_user.id))[item.id]
    return BoardReactionsRead(reactions=meta["reactions"], my_reactions=meta["my_reactions"])


@router.get("/projects/{project_id}/canvas/items/{item_id}/comments", response_model=list[BoardCommentRead])
async def list_board_comments(
    db: DbSession, membership: PortalContext, project_id: uuid.UUID, item_id: uuid.UUID
) -> list[BoardCommentRead]:
    _agency, client, _contact = membership
    _project, item = await _portal_item(db, client.id, project_id, item_id)
    comments = await boards_service.list_comments(db, item.id)
    return [BoardCommentRead(**boards_service.comment_payload(c)) for c in comments]


@router.post(
    "/projects/{project_id}/canvas/items/{item_id}/comments",
    response_model=BoardCommentRead,
    status_code=status.HTTP_201_CREATED,
)
async def add_board_comment(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    item_id: uuid.UUID,
    data: BoardCommentCreate,
) -> BoardCommentRead:
    _agency, client, _contact = membership
    project, item = await _portal_item(db, client.id, project_id, item_id)
    comment = await boards_service.add_comment(
        db, item, project, author=current_user, author_kind=AUTHOR_CLIENT, body=data.body
    )
    return BoardCommentRead(**boards_service.comment_payload(comment))


@router.delete(
    "/projects/{project_id}/canvas/items/{item_id}/comments/{comment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_board_comment(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    item_id: uuid.UUID,
    comment_id: uuid.UUID,
) -> None:
    _agency, client, _contact = membership
    project, item = await _portal_item(db, client.id, project_id, item_id)
    comment = await boards_service.get_comment_or_404(db, item.id, comment_id)
    # Portal contacts have no agency role — author-only deletion.
    await boards_service.delete_comment(db, comment, project, requested_by=current_user, requester_role="member")


# ---- Client approval ------------------------------------------------
# Only the client decides; the agency side requests/withdraws
# (boards/router.py's approval/request + approval/withdraw).


@router.post("/projects/{project_id}/canvas/items/{item_id}/approval/decide", response_model=BoardItemRead)
async def decide_board_item_approval(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    item_id: uuid.UUID,
    data: BoardApprovalDecision,
) -> BoardItemRead:
    _agency, client, _contact = membership
    project, item = await _portal_item(db, client.id, project_id, item_id)
    item = await boards_service.decide_approval(
        db, item, project, decider=current_user, decision=data.status, note=data.note
    )
    return BoardItemRead(**await boards_service.item_read(db, item, current_user.id))


@router.get("/projects/{project_id}/canvas/items/{item_id}/versions", response_model=list[BoardItemVersionRead])
async def list_board_item_versions(
    db: DbSession, membership: PortalContext, project_id: uuid.UUID, item_id: uuid.UUID
) -> list[BoardItemVersionRead]:
    _agency, client, _contact = membership
    _project, item = await _portal_item(db, client.id, project_id, item_id)
    versions = await boards_service.list_versions(db, item.id)
    return [BoardItemVersionRead(**boards_service.version_payload(v)) for v in versions]


# ---- Account access ----------------------------------------------------
# Accounts the agency asked this client to share. The client grants access on
# the platform itself and says so here; no password ever passes through Binx.


@router.get("/access", response_model=list[PortalAccessItemRead])
async def list_portal_access(db: DbSession, membership: PortalContext) -> list[PortalAccessItemRead]:
    _agency, client, _contact = membership
    return portal_items_read(await client_access_service.list_items(db, client.id))


@router.post("/access/{item_id}/shared", response_model=list[PortalAccessItemRead])
async def mark_portal_access_shared(
    db: DbSession, current_user: CurrentUser, membership: PortalContext, item_id: uuid.UUID
) -> list[PortalAccessItemRead]:
    _agency, client, _contact = membership
    item = await client_access_service.get_item_or_404(db, client.id, item_id)
    await client_access_service.mark_shared(db, client, item, actor=current_user)
    return portal_items_read(await client_access_service.list_items(db, client.id))


@router.post("/access/{item_id}/removed", response_model=list[PortalAccessItemRead])
async def mark_portal_access_removed(
    db: DbSession, current_user: CurrentUser, membership: PortalContext, item_id: uuid.UUID
) -> list[PortalAccessItemRead]:
    _agency, client, _contact = membership
    item = await client_access_service.get_item_or_404(db, client.id, item_id)
    await client_access_service.mark_removed(db, client, item, actor=current_user, by_client=True)
    return portal_items_read(await client_access_service.list_items(db, client.id))


# ---- Kickoff ---------------------------------------------------------
# One per project; only visible once staff sends it (a draft is staff-only
# same as a draft Proposal). Answering is one-shot — see
# kickoffs/service.py::submit_answers, which requires status "sent".


@router.get("/kickoffs/pending", response_model=list[PortalPendingKickoffRead])
async def list_portal_pending_kickoffs(db: DbSession, membership: PortalContext) -> list[PortalPendingKickoffRead]:
    """Every kickoff waiting on this client's answers, across all their
    projects — what the portal's "complete your kickoff" invitation reads."""
    _agency, client, _contact = membership
    return [
        PortalPendingKickoffRead(
            id=kickoff.id,
            project_id=project.id,
            project_name=project.name,
            title=kickoff.title,
            intro_message=kickoff.intro_message,
            question_count=question_count,
            required_count=required_count,
            sent_at=kickoff.sent_at,
            last_nudged_at=kickoff.last_nudged_at,
        )
        for kickoff, project, question_count, required_count in await kickoffs_service.list_pending_for_client(
            db, client.id
        )
    ]


async def _portal_kickoff_or_404(db: DbSession, client_id: uuid.UUID, project_id: uuid.UUID):
    project = await service.get_portal_project_or_404(db, client_id, project_id)
    kickoff = await kickoffs_service.get_kickoff_by_project_or_404(db, project.id)
    if kickoff.status == KICKOFF_STATUS_DRAFT:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No kickoff has been created for this project yet")
    return project, kickoff


@router.get("/projects/{project_id}/kickoff", response_model=KickoffDetailRead)
async def read_portal_kickoff(db: DbSession, membership: PortalContext, project_id: uuid.UUID) -> KickoffDetailRead:
    _agency, client, _contact = membership
    _project, kickoff = await _portal_kickoff_or_404(db, client.id, project_id)
    return await _kickoff_detail_read(db, kickoff)


@router.post(
    "/projects/{project_id}/kickoff/files", response_model=KickoffFileUploadRead, status_code=status.HTTP_201_CREATED
)
async def upload_portal_kickoff_file(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    file: Annotated[UploadFile, File()],
) -> KickoffFileUploadRead:
    """Uploads one file answer ahead of the final submit — the returned
    file_id goes on that question's KickoffAnswerInput.file_id. Reuses
    projects_service.save_project_file wholesale (same size limit, same
    storage layout), so the file also shows up in the project's own Files
    tab for staff, same as a task attachment does."""
    _agency, client, _contact = membership
    project, _kickoff = await _portal_kickoff_or_404(db, client.id, project_id)
    stored = await projects_service.save_project_file(
        db,
        project,
        uploaded_by=current_user,
        file_name=file.filename or "upload",
        content=await file.read(),
        mime_type=file.content_type or "application/octet-stream",
        from_client=True,
    )
    return KickoffFileUploadRead(file_id=stored.id, file_name=stored.file_name)


@router.post("/projects/{project_id}/kickoff/answers", response_model=KickoffDetailRead)
async def submit_portal_kickoff_answers(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    project_id: uuid.UUID,
    data: KickoffAnswersSubmit,
) -> KickoffDetailRead:
    _agency, client, _contact = membership
    _project, kickoff = await _portal_kickoff_or_404(db, client.id, project_id)
    kickoff = await kickoffs_service.submit_answers(
        db,
        kickoff,
        answered_by=current_user,
        answers=[(a.question_id, a.text_value, a.selected_options, a.file_id) for a in data.answers],
    )
    return await _kickoff_detail_read(db, kickoff)


# ---- Invoices ------------------------------------------------------


@router.get("/invoices", response_model=list[InvoiceRead])
async def list_invoices(db: DbSession, membership: PortalContext) -> list[InvoiceRead]:
    agency, client, _contact = membership
    rows = await invoicing_service.list_invoices(db, agency.id, client_id=client.id)
    # Clients never see drafts — those aren't real bills yet.
    return [
        _invoice_read(invoice, client_name, project_name)
        for invoice, client_name, project_name in rows
        if invoice.status != "draft"
    ]


async def _portal_invoice_or_404(db, agency_id: uuid.UUID, client_id: uuid.UUID, invoice_id: uuid.UUID):
    invoice = await invoicing_service.get_invoice_or_404(db, agency_id, invoice_id)
    if invoice.client_id != client_id or invoice.status == "draft":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invoice not found")
    return invoice


@router.get("/invoices/{invoice_id}", response_model=InvoiceDetailRead)
async def read_invoice(db: DbSession, membership: PortalContext, invoice_id: uuid.UUID) -> InvoiceDetailRead:
    agency, client, _contact = membership
    invoice = await _portal_invoice_or_404(db, agency.id, client.id, invoice_id)
    await invoicing_service.resolve_pending_payment(db, invoice)
    return _detail_read(invoice, *(await invoicing_service.get_invoice_context(db, invoice)))


@router.post("/invoices/{invoice_id}/pay", response_model=CheckoutSessionRead)
async def pay_invoice(
    db: DbSession, current_user: CurrentUser, membership: PortalContext, invoice_id: uuid.UUID
) -> CheckoutSessionRead:
    """Starts a real Stripe Checkout Session on the agency's own connected
    account and returns the URL to redirect to. A deliberate break from the
    old stub's "returns the paid invoice" contract — a hosted-Checkout
    redirect can't be synchronous. The payment itself is recorded by the
    Connect webhook once Stripe confirms it (see invoicing/webhooks_router.py)."""
    agency, client, _contact = membership
    invoice = await _portal_invoice_or_404(db, agency.id, client.id, invoice_id)
    if invoicing_service._display_status(invoice) not in _PAYABLE_STATUSES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This invoice isn't awaiting payment")

    billing_settings = await invoicing_service.get_or_create_billing_settings(db, agency)
    if not billing_settings.stripe_connect_charges_enabled:
        raise HTTPException(status.HTTP_409_CONFLICT, "Online payment isn't set up for this agency yet")

    checkout_url = await invoicing_service.start_invoice_checkout(
        db, invoice, agency, billing_settings, paid_by=current_user
    )
    return CheckoutSessionRead(checkout_url=checkout_url)


@router.post("/invoices/{invoice_id}/pay/confirm", response_model=CheckoutConfirmRead)
async def confirm_invoice_payment(
    db: DbSession, membership: PortalContext, invoice_id: uuid.UUID, data: CheckoutConfirmRequest
) -> CheckoutConfirmRead:
    """Called by the invoice page on its way back from Stripe Checkout (the
    success_url carries ``session_id``). Checks the session with Stripe
    directly and records the payment if it's settled, so the client gets a
    definite answer even when the Connect webhook is slow, misrouted, or
    missing. Safe to call repeatedly and alongside the webhook."""
    agency, client, _contact = membership
    invoice = await _portal_invoice_or_404(db, agency.id, client.id, invoice_id)
    billing_settings = await invoicing_service.get_or_create_billing_settings(db, agency)
    outcome = await invoicing_service.confirm_checkout_session(db, invoice, agency, billing_settings, data.session_id)

    invoice = await _portal_invoice_or_404(db, agency.id, client.id, invoice_id)
    await db.refresh(invoice)
    return CheckoutConfirmRead(
        outcome=outcome, invoice=_detail_read(invoice, *(await invoicing_service.get_invoice_context(db, invoice)))
    )


# ---- Meetings ------------------------------------------------------


@router.get("/meeting-settings", response_model=PortalMeetingSettingsRead)
async def read_portal_meeting_settings(db: DbSession, membership: PortalContext) -> PortalMeetingSettingsRead:
    agency, _client, _contact = membership
    settings = await meetings_service.get_or_create_meeting_settings(db, agency)
    return PortalMeetingSettingsRead.model_validate(settings, from_attributes=True)


@router.get("/meetings/slots", response_model=list[SlotRead])
async def read_portal_available_slots(
    db: DbSession,
    membership: PortalContext,
    from_date: date = Query(...),
    to_date: date | None = Query(default=None),
) -> list[SlotRead]:
    agency, _client, _contact = membership
    settings = await meetings_service.get_or_create_meeting_settings(db, agency)
    if not settings.self_booking_enabled:
        return []
    slots = await meetings_service.get_available_slots(db, agency, from_date=from_date, to_date=to_date)
    return [SlotRead(starts_at=starts_at, ends_at=ends_at) for starts_at, ends_at in slots]


@router.get("/meetings", response_model=list[MeetingRead])
async def list_portal_meetings(
    db: DbSession, membership: PortalContext, status_filter: str | None = Query(default=None, alias="status")
) -> list[MeetingRead]:
    agency, client, _contact = membership
    rows = await meetings_service.list_meetings(db, agency.id, client_id=client.id, status_filter=status_filter)
    return [_meeting_read(meeting, client_name, project_name) for meeting, client_name, project_name in rows]


@router.post("/meetings", response_model=MeetingRead, status_code=status.HTTP_201_CREATED)
async def book_portal_meeting(
    db: DbSession, current_user: CurrentUser, membership: PortalContext, data: PortalMeetingCreate
) -> MeetingRead:
    agency, client, _contact = membership
    settings = await meetings_service.get_or_create_meeting_settings(db, agency)
    if not settings.self_booking_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Self-service booking isn't enabled for this agency")
    meeting = await meetings_service.book_slot(
        db,
        agency,
        client,
        starts_at=data.starts_at,
        project_id=data.project_id,
        title=data.title,
        notes=data.notes,
        location=None,
        booked_by=current_user,
        booked_by_kind=CREATED_BY_CLIENT,
        bypass_notice_window=False,
    )
    return _meeting_read(*(await meetings_service.get_meeting_with_names_or_404(db, agency.id, meeting.id)))


async def _portal_meeting_or_404(db, agency_id: uuid.UUID, client_id: uuid.UUID, meeting_id: uuid.UUID):
    meeting = await meetings_service.get_meeting_or_404(db, agency_id, meeting_id)
    if meeting.client_id != client_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meeting not found")
    return meeting


@router.post("/meetings/{meeting_id}/cancel", response_model=MeetingRead)
async def cancel_portal_meeting(
    db: DbSession, current_user: CurrentUser, membership: PortalContext, meeting_id: uuid.UUID
) -> MeetingRead:
    agency, client, _contact = membership
    meeting = await _portal_meeting_or_404(db, agency.id, client.id, meeting_id)
    await meetings_service.cancel_meeting(
        db, meeting, agency, client, cancelled_by=current_user, cancelled_by_kind=CREATED_BY_CLIENT
    )
    return _meeting_read(*(await meetings_service.get_meeting_with_names_or_404(db, agency.id, meeting_id)))


# ---- Proposals ------------------------------------------------------


async def _portal_proposal_or_404(db: DbSession, agency_id: uuid.UUID, client_id: uuid.UUID, proposal_id: uuid.UUID):
    proposal = await proposals_service.get_proposal_or_404(db, agency_id, proposal_id)
    if proposal.client_id != client_id or proposal.status == "draft":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Proposal not found")
    return proposal


@router.get("/proposals", response_model=list[ProposalRead])
async def list_portal_proposals(db: DbSession, membership: PortalContext) -> list[ProposalRead]:
    agency, client, _contact = membership
    rows = await proposals_service.list_proposals(db, agency.id, client_id=client.id)
    # Clients never see drafts — those aren't real proposals yet.
    return [
        _proposal_read(proposal, lead_name, client_name)
        for proposal, lead_name, client_name in rows
        if proposal.status != "draft"
    ]


def _portal_visitor(request: Request, user) -> proposals_service.Visitor:
    return proposals_service.Visitor(
        ip_address=client_ip(request),
        user_agent=client_user_agent(request),
        label=f"{user.full_name} <{user.email}> (client portal)",
        user_id=user.id,
    )


@router.get("/proposals/{proposal_id}", response_model=ProposalDetailRead)
async def read_portal_proposal(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    preview: OptionalPortalPreview,
    proposal_id: uuid.UUID,
    request: Request,
) -> ProposalDetailRead:
    agency, client, _contact = membership
    proposal = await _portal_proposal_or_404(db, agency.id, client.id, proposal_id)
    await proposals_signing.ensure_document_record(db, proposal)
    # A staff preview isn't the client opening it: no "viewed", no notice.
    if preview is None:
        proposal = await proposals_service.record_view(db, proposal, _portal_visitor(request, current_user))
    lead_name, client_name = await _proposal_names(db, proposal)
    return await _proposal_detail_read(db, proposal, lead_name, client_name, include_acceptance=False)


@router.get("/proposals/{proposal_id}/certificate", response_model=ProposalCertificateRead)
async def portal_proposal_certificate(
    db: DbSession, membership: PortalContext, proposal_id: uuid.UUID
) -> ProposalCertificateRead:
    agency, client, _contact = membership
    proposal = await _portal_proposal_or_404(db, agency.id, client.id, proposal_id)
    return await proposals_signing.build_certificate(db, proposal)


@router.get("/proposals/{proposal_id}/certificate.pdf")
async def portal_proposal_certificate_pdf(db: DbSession, membership: PortalContext, proposal_id: uuid.UUID):
    agency, client, _contact = membership
    proposal = await _portal_proposal_or_404(db, agency.id, client.id, proposal_id)
    return await _proposal_certificate_pdf(db, proposal)


@router.get("/proposals/{proposal_id}/attachments/{attachment_id}")
async def download_portal_proposal_attachment(
    db: DbSession, membership: PortalContext, proposal_id: uuid.UUID, attachment_id: uuid.UUID
):
    agency, client, _contact = membership
    proposal = await _portal_proposal_or_404(db, agency.id, client.id, proposal_id)
    attachment = await proposals_service.get_attachment_or_404(db, proposal.id, attachment_id)
    return await _proposal_attachment_download(attachment)


@router.post("/proposals/{proposal_id}/sign", response_model=ProposalDetailRead)
async def sign_portal_proposal(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    proposal_id: uuid.UUID,
    data: PortalProposalSignRequest,
    request: Request,
    background_tasks: BackgroundTasks,
) -> ProposalDetailRead:
    """Signs with the signed-in contact's own name/email — unlike the public
    token flow, the portal already knows who this is."""
    agency, client, _contact = membership
    proposal = await _portal_proposal_or_404(db, agency.id, client.id, proposal_id)
    proposal = await proposals_service.sign_proposal(
        db,
        proposal,
        signer_name=current_user.full_name,
        signer_email=current_user.email,
        ip_address=client_ip(request),
        user_agent=client_user_agent(request),
        signed_via=proposals_service.SIGNED_VIA_PORTAL,
        consent=data.consent,
        document_hash=data.document_hash,
        actor_user_id=current_user.id,
    )
    proposals_completion.schedule(background_tasks, proposal)
    lead_name, client_name = await _proposal_names(db, proposal)
    return await _proposal_detail_read(db, proposal, lead_name, client_name, include_acceptance=False)


@router.put("/proposals/{proposal_id}/options", response_model=ProposalDetailRead)
async def choose_portal_proposal_options(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    proposal_id: uuid.UUID,
    data: ProposalOptionsRequest,
    request: Request,
) -> ProposalDetailRead:
    """The contact's package and add-ons, before signing."""
    agency, client, _contact = membership
    proposal = await _portal_proposal_or_404(db, agency.id, client.id, proposal_id)
    proposal = await proposals_service.choose_options(
        db,
        proposal,
        package_id=data.package_id,
        add_on_ids=data.add_on_ids,
        visitor=_portal_visitor(request, current_user),
    )
    lead_name, client_name = await _proposal_names(db, proposal)
    return await _proposal_detail_read(db, proposal, lead_name, client_name, include_acceptance=False)


@router.post("/proposals/{proposal_id}/decline", response_model=ProposalDetailRead)
async def decline_portal_proposal(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    proposal_id: uuid.UUID,
    data: ProposalDeclineRequest,
    request: Request,
) -> ProposalDetailRead:
    agency, client, _contact = membership
    proposal = await _portal_proposal_or_404(db, agency.id, client.id, proposal_id)
    proposal = await proposals_service.decline_proposal(
        db, proposal, reason=data.reason, visitor=_portal_visitor(request, current_user)
    )
    lead_name, client_name = await _proposal_names(db, proposal)
    return await _proposal_detail_read(db, proposal, lead_name, client_name, include_acceptance=False)


# ---- Contracts --------------------------------------------------------------


async def _portal_contract_or_404(db: DbSession, agency_id: uuid.UUID, client_id: uuid.UUID, contract_id: uuid.UUID):
    contract = await contracts_service.get_contract_or_404(db, agency_id, contract_id)
    if contract.client_id != client_id or contract.status == "draft":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contract not found")
    return contract


@router.get("/contracts", response_model=list[ContractRead])
async def list_portal_contracts(db: DbSession, membership: PortalContext) -> list[ContractRead]:
    agency, client, _contact = membership
    rows = await contracts_service.list_contracts(db, agency.id, client_id=client.id)
    return [
        _contract_read(contract, lead_name, client_name)
        for contract, lead_name, client_name in rows
        if contract.status != "draft"
    ]


def _portal_contract_visitor(request: Request, user) -> contracts_service.Visitor:
    return contracts_service.Visitor(
        ip_address=client_ip(request),
        user_agent=client_user_agent(request),
        label=f"{user.full_name} (client portal)",
        user_id=user.id,
    )


@router.get("/contracts/{contract_id}", response_model=ContractDetailRead)
async def read_portal_contract(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    preview: OptionalPortalPreview,
    contract_id: uuid.UUID,
    request: Request,
) -> ContractDetailRead:
    agency, client, _contact = membership
    contract = await _portal_contract_or_404(db, agency.id, client.id, contract_id)
    await contracts_signing.ensure_document_record(db, contract)
    # A staff preview isn't the client opening it: no "viewed", no notice.
    if preview is None:
        contract = await contracts_service.record_view(db, contract, _portal_contract_visitor(request, current_user))
    lead_name, client_name = await _contract_names(db, contract)
    return await _contract_detail_read(db, contract, lead_name, client_name)


@router.get("/contracts/{contract_id}/certificate", response_model=ContractCertificateRead)
async def portal_contract_certificate(
    db: DbSession, membership: PortalContext, contract_id: uuid.UUID
) -> ContractCertificateRead:
    agency, client, _contact = membership
    contract = await _portal_contract_or_404(db, agency.id, client.id, contract_id)
    return await contracts_signing.build_certificate(db, contract)


@router.get("/contracts/{contract_id}/certificate.pdf")
async def portal_contract_certificate_pdf(db: DbSession, membership: PortalContext, contract_id: uuid.UUID):
    agency, client, _contact = membership
    contract = await _portal_contract_or_404(db, agency.id, client.id, contract_id)
    return await _contract_certificate_pdf(db, contract)


@router.get("/contracts/{contract_id}/attachments/{attachment_id}")
async def download_portal_contract_attachment(
    db: DbSession, membership: PortalContext, contract_id: uuid.UUID, attachment_id: uuid.UUID
):
    agency, client, _contact = membership
    contract = await _portal_contract_or_404(db, agency.id, client.id, contract_id)
    attachment = await contracts_service.get_attachment_or_404(db, contract.id, attachment_id)
    return await _contract_attachment_download(attachment)


@router.post("/contracts/{contract_id}/sign", response_model=ContractDetailRead)
async def sign_portal_contract(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    contract_id: uuid.UUID,
    data: PortalContractSignRequest,
    request: Request,
) -> ContractDetailRead:
    agency, client, _contact = membership
    contract = await _portal_contract_or_404(db, agency.id, client.id, contract_id)
    contract = await contracts_service.sign_contract(
        db,
        contract,
        signer_name=current_user.full_name,
        signer_email=current_user.email,
        ip_address=client_ip(request),
        user_agent=client_user_agent(request),
        signed_via=contracts_service.SIGNED_VIA_PORTAL,
        consent=data.consent,
        document_hash=data.document_hash,
        actor_user_id=current_user.id,
    )
    lead_name, client_name = await _contract_names(db, contract)
    return await _contract_detail_read(db, contract, lead_name, client_name)


@router.post("/contracts/{contract_id}/decline", response_model=ContractDetailRead)
async def decline_portal_contract(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    contract_id: uuid.UUID,
    data: ContractDeclineRequest,
    request: Request,
) -> ContractDetailRead:
    agency, client, _contact = membership
    contract = await _portal_contract_or_404(db, agency.id, client.id, contract_id)
    contract = await contracts_service.decline_contract(
        db, contract, reason=data.reason, visitor=_portal_contract_visitor(request, current_user)
    )
    lead_name, client_name = await _contract_names(db, contract)
    return await _contract_detail_read(db, contract, lead_name, client_name)


# ---- Messages ------------------------------------------------------


async def _portal_conversation_or_404(db, agency, client_id: uuid.UUID, conversation_id: uuid.UUID, user):
    conversation, participant = await messaging_service.get_conversation_for_participant_or_404(
        db, agency.id, conversation_id, user
    )
    if conversation.client_id != client_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found")
    return conversation, participant


async def _viewer_conversation_or_404(db, agency, client_id: uuid.UUID, conversation_id: uuid.UUID, viewer):
    """The conversation as ``viewer`` (see PortalViewer) sees it, with their
    participant row and the user to read it as. A preview as a new contact
    (viewer None) reads any client-linked thread as messaging's stand-in."""
    if viewer is None:
        conversation = await messaging_service.get_client_conversation_or_404(db, agency.id, client_id, conversation_id)
        return (
            conversation,
            messaging_service.new_contact_participant(conversation),
            messaging_service.new_contact_viewer(),
        )
    conversation, participant = await _portal_conversation_or_404(db, agency, client_id, conversation_id, viewer)
    return conversation, participant, viewer


@router.get("/conversations", response_model=list[ConversationRead])
async def list_conversations(db: DbSession, viewer: PortalViewer, membership: PortalContext) -> list[ConversationRead]:
    agency, client, _contact = membership
    if viewer is None:
        rows = await messaging_service.list_client_conversations_as_new_contact(db, agency, client.id)
    else:
        rows = await messaging_service.list_conversations(db, agency, viewer, client_id=client.id)
    return [ConversationRead.model_validate(row) for row in rows]


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailRead)
async def read_conversation(
    db: DbSession, viewer: PortalViewer, membership: PortalContext, conversation_id: uuid.UUID
) -> ConversationDetailRead:
    agency, client, _contact = membership
    conversation, participant, as_user = await _viewer_conversation_or_404(
        db, agency, client.id, conversation_id, viewer
    )
    detail = await messaging_service.conversation_detail(db, conversation, as_user, participant)
    return ConversationDetailRead.model_validate(detail)


@router.get("/conversations/{conversation_id}/messages", response_model=list[MessageRead])
async def list_messages(
    db: DbSession,
    viewer: PortalViewer,
    membership: PortalContext,
    conversation_id: uuid.UUID,
    limit: int = Query(default=50, ge=1, le=100),
    before: datetime | None = None,
) -> list[MessageRead]:
    agency, client, _contact = membership
    conversation, _p, _u = await _viewer_conversation_or_404(db, agency, client.id, conversation_id, viewer)
    return await messaging_service.list_messages(db, conversation, limit=limit, before=before)


@router.post(
    "/conversations/{conversation_id}/messages",
    response_model=MessageRead,
    status_code=status.HTTP_201_CREATED,
)
async def post_message(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    conversation_id: uuid.UUID,
    body: Annotated[str, Form(max_length=8192)] = "",
    files: Annotated[list[UploadFile] | None, File()] = None,
) -> MessageRead:
    agency, client, _contact = membership
    conversation, _p = await _portal_conversation_or_404(db, agency, client.id, conversation_id, current_user)
    uploads: list[tuple[str, bytes, str]] = []
    for upload in files or []:
        uploads.append(
            (upload.filename or "upload", await upload.read(), upload.content_type or "application/octet-stream")
        )
    return await messaging_service.post_message(
        db, conversation, sender=current_user, body=body, uploads=uploads, sender_kind=SENDER_CLIENT
    )


@router.get("/conversations/{conversation_id}/participants/{user_id}/avatar")
async def download_participant_avatar(
    db: DbSession, viewer: PortalViewer, membership: PortalContext, conversation_id: uuid.UUID, user_id: uuid.UUID
):
    agency, client, _contact = membership
    conversation, _p, _u = await _viewer_conversation_or_404(db, agency, client.id, conversation_id, viewer)
    path, mime_type = await messaging_service.get_participant_avatar_or_404(db, conversation, user_id)
    return await storage.response(path, media_type=mime_type or "image/png")


@router.post("/conversations/{conversation_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_read(
    db: DbSession,
    current_user: CurrentUser,
    membership: PortalContext,
    preview: OptionalPortalPreview,
    conversation_id: uuid.UUID,
) -> None:
    # The thread view calls this on its own. A staff preview may (it's in
    # dependencies.PREVIEW_NOOP_ROUTES) but marks nothing: the contact's
    # unread counts are theirs.
    if preview is not None:
        return
    agency, client, _contact = membership
    conversation, participant = await _portal_conversation_or_404(db, agency, client.id, conversation_id, current_user)
    await messaging_service.mark_read(db, conversation, participant)
