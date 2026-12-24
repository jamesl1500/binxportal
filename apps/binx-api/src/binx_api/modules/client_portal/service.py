"""Client-portal service: the client-contact invitation flow (mirrors
agencies/service.py's invitation half) plus the read helpers that back the
`/portal` router. Reuses the projects / invoicing / messaging services wholesale
— a client contact is a real `User`, so the only thing that differs is the
access scope (one AgencyClient) rather than agency membership.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import NoReturn

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core.images import image_version as _image_version
from binx_api.core.security import generate_opaque_token, hash_token
from binx_api.modules.activity import service as activity_service
from binx_api.modules.activity.models import CATEGORY_CLIENTS
from binx_api.modules.agencies.models import Agency, AgencyClient, AgencyMember
from binx_api.modules.agencies.service import (
    get_or_create_agency_profile,
    get_or_create_client_branding,
)
from binx_api.modules.client_portal.models import (
    CONTACT_INVITATION_ACCEPTED,
    CONTACT_INVITATION_PENDING,
    CONTACT_INVITATION_REVOKED,
    ClientContact,
    ClientInvitation,
)
from binx_api.modules.client_portal.schemas import (
    PortalAgencyRead,
    PortalBoardColumn,
    PortalClientRead,
    PortalProgress,
    PortalTaskListRead,
    PortalTaskRead,
    PortalTeamMemberRead,
    PortalTeamProjectRead,
)
from binx_api.modules.invoicing.service import get_or_create_billing_settings
from binx_api.modules.messaging.models import Conversation, ConversationParticipant
from binx_api.modules.notifications import service as notifications_service
from binx_api.modules.notifications.models import CATEGORY_TEAM as NOTIFY_CATEGORY_TEAM
from binx_api.modules.projects.models import Project, ProjectMember, ProjectRole, ProjectTask, ProjectTaskList
from binx_api.modules.users.models import (
    VISIBILITY_PRIVATE,
    User,
    UserPrivacySettings,
    UserProfile,
    UserTutorialProgress,
)

INVITATION_EXPIRE_DAYS = 7


# ---- Branding read model -------------------------------------------------


async def portal_agency_read(db: AsyncSession, agency: Agency) -> PortalAgencyRead:
    profile = await get_or_create_agency_profile(db, agency)
    billing_settings = await get_or_create_billing_settings(db, agency)
    return PortalAgencyRead(
        id=agency.id,
        name=agency.name,
        has_logo=profile.logo_storage_path is not None,
        logo_version=_image_version(profile.logo_storage_path),
        brand_color=profile.brand_color,
        stripe_charges_enabled=billing_settings.stripe_connect_charges_enabled,
    )


# ---- Contacts ----------------------------------------------------------


async def list_client_contacts(db: AsyncSession, client_id: uuid.UUID) -> list[tuple[ClientContact, User]]:
    result = await db.execute(
        select(ClientContact, User)
        .join(User, User.id == ClientContact.user_id)
        .where(ClientContact.client_id == client_id)
        .order_by(ClientContact.created_at)
    )
    return [(contact, user) for contact, user in result.all()]


async def primary_contact_email(db: AsyncSession, client_id: uuid.UUID) -> str | None:
    """Who to email about this client's to-dos: the primary contact, else the
    longest-standing one, else nobody."""
    contacts = await list_client_contacts(db, client_id)
    for contact, user in contacts:
        if contact.is_primary:
            return user.email
    return contacts[0][1].email if contacts else None


def default_preview_contact(contacts: list[tuple[ClientContact, User]]) -> ClientContact | None:
    """Who "View portal as client" previews as unless staff pick someone:
    the primary contact, else the longest-standing one, else nobody (a new
    contact's view). ``contacts`` is in list_client_contacts' order."""
    for contact, _user in contacts:
        if contact.is_primary:
            return contact
    return contacts[0][0] if contacts else None


async def log_portal_preview(
    db: AsyncSession,
    *,
    staff_user: User,
    agency: Agency,
    client: AgencyClient,
    contact_user: User | None,
) -> None:
    """Record a staff member opening (or switching) a "View portal as
    client" preview in the agency's activity log — team-visible, like the
    rest of a client's portal activity, so everyone can see who looked at
    a client's portal and as whom."""
    as_whom = contact_user.full_name if contact_user else "a newly invited contact"
    await activity_service.log_agency_activity(
        db,
        agency.id,
        category=CATEGORY_CLIENTS,
        event_type="portal_previewed",
        summary=f"{staff_user.full_name} previewed {client.name}'s client portal as {as_whom}",
        actor=staff_user,
        target_type="client",
        target_id=client.id,
        target_name=client.name,
    )


async def portal_dismissed_popups(db: AsyncSession, user_id: uuid.UUID) -> list[str]:
    """The portal onboarding ids a contact has dismissed, for a staff preview
    of their portal. Read-only: unlike users.service.get_tutorial_progress it
    never creates the row, since a preview must not write as the contact."""
    raw = await db.scalar(select(UserTutorialProgress.dismissed_popups).where(UserTutorialProgress.user_id == user_id))
    ids = json.loads(raw) if raw else []
    return [i for i in ids if isinstance(i, str) and i.startswith("portal-")]


async def get_portal_memberships(db: AsyncSession, user: User) -> list[tuple[Agency, AgencyClient, ClientContact]]:
    """Every (agency, client) the signed-in user has portal access to. An
    agency on its deletion hold gives no access until it's restored."""
    result = await db.execute(
        select(Agency, AgencyClient, ClientContact)
        .join(ClientContact, ClientContact.agency_id == Agency.id)
        .join(AgencyClient, AgencyClient.id == ClientContact.client_id)
        .where(ClientContact.user_id == user.id, Agency.deletion_scheduled_for.is_(None))
        .order_by(ClientContact.created_at)
    )
    return [(agency, client, contact) for agency, client, contact in result.all()]


async def raise_no_portal_access(db: AsyncSession, user: User) -> NoReturn:
    """Why someone has no active portal. 423: their agency is on its deletion
    hold. 410: they had access and it ended (unless they've since joined an
    agency's team). The web app shows both a notice instead of sending them
    to staff onboarding. 403: they were never a client contact."""
    held = await db.scalar(select(ClientContact.id).where(ClientContact.user_id == user.id).limit(1))
    if held is not None:
        raise HTTPException(status.HTTP_423_LOCKED, "This client portal is currently unavailable")
    if user.was_portal_contact:
        is_staff = await db.scalar(select(AgencyMember.id).where(AgencyMember.user_id == user.id).limit(1))
        if is_staff is None:
            raise HTTPException(status.HTTP_410_GONE, "You no longer have access to this client portal")
    raise HTTPException(status.HTTP_403_FORBIDDEN, "This account has no client portal access")


async def get_contact_or_404(db: AsyncSession, client_id: uuid.UUID, contact_id: uuid.UUID) -> ClientContact:
    result = await db.execute(
        select(ClientContact).where(ClientContact.id == contact_id, ClientContact.client_id == client_id)
    )
    contact = result.scalar_one_or_none()
    if contact is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contact not found")
    return contact


async def remove_client_contact(db: AsyncSession, contact: ClientContact) -> None:
    await db.delete(contact)
    await db.commit()


async def _is_already_contact(db: AsyncSession, client_id: uuid.UUID, email: str) -> bool:
    result = await db.execute(
        select(ClientContact.id)
        .join(User, User.id == ClientContact.user_id)
        .where(ClientContact.client_id == client_id, func.lower(User.email) == email.lower())
    )
    return result.scalar_one_or_none() is not None


# ---- Invitations (mirror agencies/service.py) -------------------------


async def create_client_invitation(
    db: AsyncSession, agency: Agency, client: AgencyClient, *, email: str, invited_by: User
) -> tuple[ClientInvitation, str]:
    if await _is_already_contact(db, client.id, email):
        raise HTTPException(status.HTTP_409_CONFLICT, "That person is already a portal contact for this client")

    result = await db.execute(
        select(ClientInvitation).where(
            ClientInvitation.client_id == client.id,
            func.lower(ClientInvitation.email) == email.lower(),
            ClientInvitation.status == CONTACT_INVITATION_PENDING,
        )
    )
    invitation = result.scalar_one_or_none()

    raw_token = generate_opaque_token()
    expires_at = datetime.now(UTC) + timedelta(days=INVITATION_EXPIRE_DAYS)

    if invitation is None:
        invitation = ClientInvitation(
            agency_id=agency.id,
            client_id=client.id,
            email=email,
            invited_by_id=invited_by.id,
            token_hash=hash_token(raw_token),
            status=CONTACT_INVITATION_PENDING,
            expires_at=expires_at,
        )
        db.add(invitation)
    else:
        invitation.invited_by_id = invited_by.id
        invitation.token_hash = hash_token(raw_token)
        invitation.expires_at = expires_at

    await db.commit()
    await db.refresh(invitation)
    return invitation, raw_token


async def list_client_invitations(
    db: AsyncSession, client_id: uuid.UUID, *, include_all: bool = False
) -> list[tuple[ClientInvitation, User]]:
    query = (
        select(ClientInvitation, User)
        .join(User, User.id == ClientInvitation.invited_by_id)
        .where(ClientInvitation.client_id == client_id)
        .order_by(ClientInvitation.created_at.desc())
    )
    if not include_all:
        query = query.where(ClientInvitation.status == CONTACT_INVITATION_PENDING)
    result = await db.execute(query)
    return [(invitation, inviter) for invitation, inviter in result.all()]


async def get_client_invitation_or_404(
    db: AsyncSession, client_id: uuid.UUID, invitation_id: uuid.UUID
) -> ClientInvitation:
    result = await db.execute(
        select(ClientInvitation).where(ClientInvitation.id == invitation_id, ClientInvitation.client_id == client_id)
    )
    invitation = result.scalar_one_or_none()
    if invitation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")
    return invitation


async def resend_client_invitation(
    db: AsyncSession, agency: Agency, client: AgencyClient, invitation: ClientInvitation, *, invited_by: User
) -> tuple[ClientInvitation, str]:
    if invitation.status != CONTACT_INVITATION_PENDING:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a pending invitation can be resent")
    return await create_client_invitation(db, agency, client, email=invitation.email, invited_by=invited_by)


# How soon the same invitation can be re-sent by the invitee. The request is
# unauthenticated and sends mail to whatever address was invited, so without
# this anyone who knew the address could flood that inbox.
SELF_RESEND_COOLDOWN = timedelta(minutes=2)


async def reissue_active_invitations(
    db: AsyncSession, *, email: str, agency_name: str, agency_id: uuid.UUID | None = None
) -> list[tuple[ClientInvitation, Agency, AgencyClient, User, str]]:
    """Self-service resend: the invitee names the agency and their email.

    Finds every invitation from that agency to that address that is still
    active — pending (so not accepted or revoked) and not yet expired — and
    gives each a fresh token to email. Returns nothing when there is no match;
    the caller answers identically either way, so this can't be used to probe
    who has been invited where.

    Unlike a staff resend this does NOT push the expiry out or change who the
    invitation is from: an invitee can get their link again, but only staff
    can extend an invitation. The old link stops working, because only the
    token's hash is stored and the link can't be rebuilt from it.
    """
    if agency_id is not None:
        agency_filter = Agency.id == agency_id
    else:
        # Agency names aren't unique; an exact (case-insensitive) match on a
        # shared name re-sends for each of them that invited this address.
        agency_filter = func.lower(Agency.name) == agency_name.strip().lower()

    now = datetime.now(UTC)
    result = await db.execute(
        select(ClientInvitation, Agency, AgencyClient, User)
        .join(Agency, Agency.id == ClientInvitation.agency_id)
        .join(AgencyClient, AgencyClient.id == ClientInvitation.client_id)
        .join(User, User.id == ClientInvitation.invited_by_id)
        .where(
            agency_filter,
            Agency.deletion_scheduled_for.is_(None),
            func.lower(ClientInvitation.email) == email.lower(),
            ClientInvitation.status == CONTACT_INVITATION_PENDING,
            ClientInvitation.expires_at > now,
        )
    )

    reissued: list[tuple[ClientInvitation, Agency, AgencyClient, User, str]] = []
    for invitation, agency, client, inviter in result.all():
        last_sent = invitation.updated_at
        if last_sent is not None:
            if last_sent.tzinfo is None:
                last_sent = last_sent.replace(tzinfo=UTC)
            if now - last_sent < SELF_RESEND_COOLDOWN:
                continue
        raw_token = generate_opaque_token()
        invitation.token_hash = hash_token(raw_token)
        invitation.updated_at = now
        reissued.append((invitation, agency, client, inviter, raw_token))

    if reissued:
        await db.commit()
    return reissued


async def reissue_latest_invitation(db: AsyncSession, email: str) -> str | None:
    """A fresh token for the newest active invitation to ``email``, or None.
    For a verification email that has to lead back to the invite. As in
    ``reissue_active_invitations``, the expiry stays put and the old link
    stops working."""
    invitation = await db.scalar(
        select(ClientInvitation)
        .join(Agency, Agency.id == ClientInvitation.agency_id)
        .where(
            Agency.deletion_scheduled_for.is_(None),
            func.lower(ClientInvitation.email) == email.lower(),
            ClientInvitation.status == CONTACT_INVITATION_PENDING,
            ClientInvitation.expires_at > datetime.now(UTC),
        )
        .order_by(ClientInvitation.created_at.desc())
        .limit(1)
    )
    if invitation is None:
        return None
    raw_token = generate_opaque_token()
    invitation.token_hash = hash_token(raw_token)
    await db.commit()
    return raw_token


async def revoke_client_invitation(db: AsyncSession, invitation: ClientInvitation) -> None:
    invitation.status = CONTACT_INVITATION_REVOKED
    await db.commit()


async def _get_valid_client_invitation(db: AsyncSession, raw_token: str) -> ClientInvitation:
    result = await db.execute(select(ClientInvitation).where(ClientInvitation.token_hash == hash_token(raw_token)))
    invitation = result.scalar_one_or_none()
    if (
        invitation is None
        or invitation.status != CONTACT_INVITATION_PENDING
        or invitation.expires_at < datetime.now(UTC)
    ):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This invitation link is invalid or has expired")
    agency = await db.get(Agency, invitation.agency_id)
    if agency is None or agency.deletion_scheduled_for is not None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This invitation link is invalid or has expired")
    return invitation


# Suggestions for the "which agency invited you?" field on the portal's
# resend-invitation page. This is reachable without an account, so it is kept
# deliberately narrow: nothing for fewer than AGENCY_SEARCH_MIN_CHARS
# characters (no "list everything") and only a handful of names per query,
# the ones that *start with* the text first.
AGENCY_SEARCH_MIN_CHARS = 2
AGENCY_SEARCH_LIMIT = 6


async def search_agencies_by_name(db: AsyncSession, query: str) -> list[Agency]:
    term = query.strip()
    if len(term) < AGENCY_SEARCH_MIN_CHARS:
        return []
    # The text is user-supplied: escape LIKE's own wildcards so "%" or "_"
    # match literally instead of widening the search.
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    name = func.lower(Agency.name)
    prefix = f"{escaped.lower()}%"
    result = await db.scalars(
        select(Agency)
        .where(name.like(f"%{escaped.lower()}%", escape="\\"), Agency.deletion_scheduled_for.is_(None))
        .order_by(name.like(prefix, escape="\\").desc(), name, Agency.id)
        .limit(AGENCY_SEARCH_LIMIT)
    )
    return list(result)


async def preview_client_invitation(
    db: AsyncSession, raw_token: str
) -> tuple[ClientInvitation, Agency, AgencyClient, User]:
    invitation = await _get_valid_client_invitation(db, raw_token)
    agency = await db.get(Agency, invitation.agency_id)
    client = await db.get(AgencyClient, invitation.client_id)
    inviter = await db.get(User, invitation.invited_by_id)
    assert agency is not None and client is not None and inviter is not None
    return invitation, agency, client, inviter


async def accept_client_invitation(
    db: AsyncSession, raw_token: str, *, accepting_user: User
) -> tuple[Agency, AgencyClient, ClientContact]:
    invitation = await _get_valid_client_invitation(db, raw_token)

    if invitation.email.lower() != accepting_user.email.lower():
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This invitation was sent to a different email address")

    existing = await db.execute(
        select(ClientContact).where(
            ClientContact.client_id == invitation.client_id, ClientContact.user_id == accepting_user.id
        )
    )
    contact = existing.scalar_one_or_none()
    if contact is None:
        has_primary = await db.execute(
            select(ClientContact.id).where(ClientContact.client_id == invitation.client_id).limit(1)
        )
        contact = ClientContact(
            agency_id=invitation.agency_id,
            client_id=invitation.client_id,
            user_id=accepting_user.id,
            is_primary=has_primary.scalar_one_or_none() is None,
        )
        db.add(contact)

    accepting_user.was_portal_contact = True
    invitation.status = CONTACT_INVITATION_ACCEPTED
    invitation.accepted_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(contact)

    # Pull the new contact into every conversation already linked to this client.
    await _join_client_conversations(db, invitation.client_id, accepting_user.id)

    agency = await db.get(Agency, invitation.agency_id)
    client = await db.get(AgencyClient, invitation.client_id)
    assert agency is not None and client is not None

    # Post-commit feed writes (see the cross-cutting-event-feeds memory).
    await notifications_service.notify(
        db,
        user_id=invitation.invited_by_id,
        category=NOTIFY_CATEGORY_TEAM,
        event_type="portal_contact_joined",
        title=f"{accepting_user.full_name} joined {client.name}'s portal",
        body="They accepted your invitation and can now see projects, invoices and messages.",
        link=f"/clients/{client.id}/settings",
        agency_id=agency.id,
        actor=accepting_user,
    )
    await activity_service.log_agency_activity(
        db,
        agency.id,
        category=CATEGORY_CLIENTS,
        event_type="portal_contact_joined",
        summary=f"{accepting_user.full_name} joined {client.name}'s client portal",
        actor=accepting_user,
        target_type="client",
        target_id=client.id,
        target_name=client.name,
    )
    # An accepted proposal's kickoff waits for the client's first portal
    # contact; this is that moment.
    from binx_api.modules.proposals import acceptance

    await acceptance.on_contact_joined(db, invitation.client_id)
    return agency, client, contact


async def _join_client_conversations(db: AsyncSession, client_id: uuid.UUID, user_id: uuid.UUID) -> None:
    convo_ids = (await db.execute(select(Conversation.id).where(Conversation.client_id == client_id))).scalars().all()
    if not convo_ids:
        return
    already = set(
        (
            await db.execute(
                select(ConversationParticipant.conversation_id).where(
                    ConversationParticipant.conversation_id.in_(convo_ids),
                    ConversationParticipant.user_id == user_id,
                )
            )
        )
        .scalars()
        .all()
    )
    for cid in convo_ids:
        if cid not in already:
            db.add(ConversationParticipant(conversation_id=cid, user_id=user_id))
    await db.commit()


# ---- Portal reads: projects + progress -------------------------------


def _progress(total: int, done: int) -> PortalProgress:
    percent = round(done / total * 100) if total else 0
    return PortalProgress(total_tasks=total, done_tasks=done, percent=percent)


async def _progress_for(
    db: AsyncSession, project_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[PortalProgress, list[PortalBoardColumn]]]:
    """Each project's columns (with task counts) and progress, for any number
    of projects in two queries, so the projects list doesn't cost two per
    project."""
    if not project_ids:
        return {}
    lists = (
        (
            await db.execute(
                select(ProjectTaskList)
                .where(ProjectTaskList.project_id.in_(project_ids))
                .order_by(ProjectTaskList.project_id, ProjectTaskList.position)
            )
        )
        .scalars()
        .all()
    )
    counts = dict(
        (
            await db.execute(
                select(ProjectTask.list_id, func.count())
                .where(ProjectTask.project_id.in_(project_ids))
                .group_by(ProjectTask.list_id)
            )
        ).all()
    )
    columns_by_project: dict[uuid.UUID, list[PortalBoardColumn]] = {pid: [] for pid in project_ids}
    for lst in lists:
        columns_by_project[lst.project_id].append(
            PortalBoardColumn(name=lst.name, position=lst.position, task_count=counts.get(lst.id, 0))
        )
    out: dict[uuid.UUID, tuple[PortalProgress, list[PortalBoardColumn]]] = {}
    for pid, columns in columns_by_project.items():
        total = sum(c.task_count for c in columns)
        # "Done" = whatever sits in the final column (its position is implicit status).
        done = columns[-1].task_count if columns else 0
        out[pid] = (_progress(total, done), columns)
    return out


async def _project_progress(db: AsyncSession, project_id: uuid.UUID) -> tuple[PortalProgress, list[PortalBoardColumn]]:
    return (await _progress_for(db, [project_id]))[project_id]


async def list_portal_projects(db: AsyncSession, client_id: uuid.UUID) -> list[tuple[Project, PortalProgress]]:
    projects = (
        (await db.execute(select(Project).where(Project.client_id == client_id).order_by(Project.created_at.desc())))
        .scalars()
        .all()
    )
    progress = await _progress_for(db, [project.id for project in projects])
    return [(project, progress[project.id][0]) for project in projects]


async def get_portal_project_or_404(db: AsyncSession, client_id: uuid.UUID, project_id: uuid.UUID) -> Project:
    result = await db.execute(select(Project).where(Project.id == project_id, Project.client_id == client_id))
    project = result.scalar_one_or_none()
    if project is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    return project


async def portal_project_detail(db: AsyncSession, project: Project) -> tuple[PortalProgress, list[PortalBoardColumn]]:
    return await _project_progress(db, project.id)


async def portal_task_board(db: AsyncSession, project_id: uuid.UUID) -> list[PortalTaskListRead]:
    """The read-only task board a client sees (GET /portal/projects/{id}/board)
    — same columns the agency team works in, trimmed to title/description/due
    date per task. No assignee (an internal staff member) and no comments,
    matching every other portal read in this module."""
    lists = (
        (
            await db.execute(
                select(ProjectTaskList)
                .where(ProjectTaskList.project_id == project_id)
                .order_by(ProjectTaskList.position)
            )
        )
        .scalars()
        .all()
    )
    tasks = (
        (
            await db.execute(
                select(ProjectTask).where(ProjectTask.project_id == project_id).order_by(ProjectTask.position)
            )
        )
        .scalars()
        .all()
    )
    tasks_by_list: dict[uuid.UUID, list[ProjectTask]] = {}
    for task in tasks:
        tasks_by_list.setdefault(task.list_id, []).append(task)

    return [
        PortalTaskListRead(
            id=lst.id,
            name=lst.name,
            position=lst.position,
            tasks=[
                PortalTaskRead(
                    id=t.id, title=t.title, description=t.description, due_date=t.due_date, position=t.position
                )
                for t in tasks_by_list.get(lst.id, [])
            ],
        )
        for lst in lists
    ]


# ---- Portal reads: the team on this client's projects ---------------------


def _client_team_query(agency_id: uuid.UUID, client_id: uuid.UUID):
    """ProjectMember rows on this client's projects, limited to people who
    are still members of the agency."""
    return (
        select(ProjectMember, Project, ProjectRole, User, AgencyMember, UserPrivacySettings, UserProfile)
        .join(Project, Project.id == ProjectMember.project_id)
        .join(User, User.id == ProjectMember.user_id)
        .join(AgencyMember, (AgencyMember.user_id == User.id) & (AgencyMember.agency_id == agency_id))
        .outerjoin(ProjectRole, ProjectRole.id == ProjectMember.role_id)
        .outerjoin(UserPrivacySettings, UserPrivacySettings.user_id == User.id)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(Project.client_id == client_id)
    )


async def list_portal_team(db: AsyncSession, agency_id: uuid.UUID, client_id: uuid.UUID) -> list[PortalTeamMemberRead]:
    """The people a client sees on "My Team": everyone assigned to at least
    one of their projects, one entry per person with the projects (and custom
    project roles) they hold. Not the whole agency roster.

    Contact details follow the same privacy settings that gate the staff
    roster (agencies/router.py::_member_read) — email unless the member
    turned off sharing it, phone only if they turned sharing on, and neither
    phone for a private profile."""
    rows = (await db.execute(_client_team_query(agency_id, client_id).order_by(User.full_name, Project.name))).all()

    team: dict[uuid.UUID, PortalTeamMemberRead] = {}
    for _project_member, project, role, user, agency_member, privacy, profile in rows:
        entry = team.get(user.id)
        if entry is None:
            is_private = privacy is not None and privacy.profile_visibility == VISIBILITY_PRIVATE
            show_email = privacy is None or privacy.show_email_to_team
            show_phone = not is_private and privacy is not None and privacy.show_phone_to_team
            avatar_path = profile.avatar_storage_path if profile else None
            entry = team[user.id] = PortalTeamMemberRead(
                user_id=user.id,
                full_name=user.full_name,
                job_title=agency_member.title or user.job_title,
                email=user.email if show_email else None,
                phone=user.phone_number if show_phone else None,
                has_avatar=avatar_path is not None,
                avatar_version=_image_version(avatar_path),
                projects=[],
            )
        entry.projects.append(
            PortalTeamProjectRead(
                id=project.id,
                name=project.name,
                role_name=role.name if role else None,
                role_color=role.color if role else None,
            )
        )
    return list(team.values())


async def get_portal_team_avatar_or_404(
    db: AsyncSession, agency_id: uuid.UUID, client_id: uuid.UUID, user_id: uuid.UUID
) -> tuple[str, str | None]:
    """The ``(storage_path, mime_type)`` of the avatar of someone on this
    client's team — 404 for anyone who isn't on one of the client's projects,
    so this can't be used to look up arbitrary users. The path is returned
    already checked (typed ``str``, never ``None``)."""
    row = (await db.execute(_client_team_query(agency_id, client_id).where(User.id == user_id).limit(1))).first()
    profile = row[6] if row else None
    if profile is None or not profile.avatar_storage_path:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No avatar set")
    return profile.avatar_storage_path, profile.avatar_mime_type


async def portal_client_read(db: AsyncSession, client: AgencyClient) -> PortalClientRead:
    branding = await get_or_create_client_branding(db, client)
    return PortalClientRead(
        id=client.id,
        name=client.name,
        has_logo=branding.logo_storage_path is not None,
        logo_version=_image_version(branding.logo_storage_path),
        primary_color=branding.primary_color,
        accent_color=branding.accent_color,
        welcome_message=branding.welcome_message,
    )


async def portal_logo_path(db: AsyncSession, agency: Agency, client: AgencyClient) -> tuple[str, str] | None:
    """The (storage_path, mime_type) for the client's own logo, or the
    agency's own as a fallback — whichever `GET /portal/logo` should stream.
    None when neither is set."""
    branding = await get_or_create_client_branding(db, client)
    if branding.logo_storage_path:
        return branding.logo_storage_path, branding.logo_mime_type or "image/png"
    profile = await get_or_create_agency_profile(db, agency)
    if profile.logo_storage_path:
        return profile.logo_storage_path, profile.logo_mime_type or "image/png"
    return None
