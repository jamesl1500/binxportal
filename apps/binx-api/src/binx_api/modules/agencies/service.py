import re
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from binx_api.core import storage
from binx_api.core.config import get_settings
from binx_api.core.database import get_or_create
from binx_api.core.images import IMAGE_EXTENSIONS, validate_image
from binx_api.core.security import generate_opaque_token, hash_token
from binx_api.modules.activity import service as activity_service
from binx_api.modules.activity.models import CATEGORY_TEAM, VISIBILITY_ADMIN
from binx_api.modules.agencies.models import (
    INVITATION_ACCEPTED,
    INVITATION_PENDING,
    INVITATION_REVOKED,
    ROLE_OWNER,
    Agency,
    AgencyClient,
    AgencyInvitation,
    AgencyMember,
    AgencyProfile,
    ClientPortalBranding,
)
from binx_api.modules.billing import service as billing_service
from binx_api.modules.billing.models import PLAN_STARTER
from binx_api.modules.client_portal.models import ClientContact
from binx_api.modules.notifications import service as notifications_service
from binx_api.modules.notifications.models import CATEGORY_TEAM as NOTIFY_CATEGORY_TEAM
from binx_api.modules.notifications.models import EVENT_INVITE_ACCEPTED as NOTIFY_EVENT_INVITE_ACCEPTED
from binx_api.modules.users.models import User, UserPrivacySettings, UserProfile

settings = get_settings()

INVITATION_EXPIRE_DAYS = 7

_SLUG_INVALID_CHARS = re.compile(r"[^a-z0-9]+")


def _slugify(value: str) -> str:
    slug = _SLUG_INVALID_CHARS.sub("-", value.lower()).strip("-")
    return slug or "agency"


async def _slug_taken(db: AsyncSession, slug: str) -> bool:
    result = await db.execute(select(Agency.id).where(Agency.slug == slug))
    return result.scalar_one_or_none() is not None


async def _generate_unique_slug(db: AsyncSession, name: str) -> str:
    base = _slugify(name)
    slug = base
    suffix = 2
    while await _slug_taken(db, slug):
        slug = f"{base}-{suffix}"
        suffix += 1
    return slug


# ---- Subdomain (foundryframe.binxportal.com) -----------------------------
# Gated to this plan and above (billing_service.agency_plan_at_least). A
# downgrade below it never clears an agency's stored subdomain — it just
# stops get_agency_by_subdomain from resolving it, so the name stays
# reserved for when the agency upgrades again.
SUBDOMAIN_MIN_PLAN = PLAN_STARTER

# DNS label rules: lowercase letters/digits/hyphens, 3-63 chars, can't
# start or end with a hyphen.
_SUBDOMAIN_PATTERN = re.compile(r"^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")

# Reserved so a chosen subdomain can never shadow an existing or
# likely-future first-party host (infra/lib/dns-stack.ts's own records
# included) or read as an official/system page.
RESERVED_SUBDOMAINS: frozenset[str] = frozenset(
    {
        "www",
        "api",
        "app",
        "admin",
        "staging",
        "mail",
        "ftp",
        "smtp",
        "ns1",
        "ns2",
        "portal",
        "dashboard",
        "root",
        "support",
        "help",
        "status",
        "docs",
        "blog",
        "cdn",
        "assets",
        "static",
        "test",
        "dev",
        "stage",
        "billing",
        "login",
        "signup",
        "auth",
        "images",
        "img",
        "files",
        "secure",
        "web",
    }
)


def validate_subdomain(value: str) -> str:
    """Normalizes and validates a candidate subdomain, raising a 400 with a
    user-facing reason on anything that wouldn't make a valid, available DNS
    label. Doesn't check uniqueness — see _subdomain_taken for that."""
    candidate = value.strip().lower()
    if not _SUBDOMAIN_PATTERN.fullmatch(candidate):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Subdomain must be 3-63 characters: lowercase letters, numbers, and hyphens, "
            "and can't start or end with a hyphen.",
        )
    if candidate in RESERVED_SUBDOMAINS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f'"{candidate}" is reserved and can\'t be used')
    return candidate


async def _subdomain_taken(db: AsyncSession, subdomain: str, *, exclude_agency_id: uuid.UUID | None = None) -> bool:
    stmt = select(Agency.id).where(Agency.subdomain == subdomain)
    if exclude_agency_id is not None:
        stmt = stmt.where(Agency.id != exclude_agency_id)
    result = await db.execute(stmt)
    return result.scalar_one_or_none() is not None


async def update_agency_subdomain(
    db: AsyncSession, agency: Agency, *, subdomain: str | None, actor: User | None = None
) -> Agency:
    """Sets (or clears, with ``subdomain=None``) the agency's custom
    subdomain. Setting one requires the agency's current plan to be at
    SUBDOMAIN_MIN_PLAN or above; clearing is always allowed."""
    if subdomain is not None:
        if not await billing_service.agency_plan_at_least(db, agency.id, SUBDOMAIN_MIN_PLAN):
            raise HTTPException(
                status.HTTP_402_PAYMENT_REQUIRED,
                "Custom subdomains require the Starter plan or above. Upgrade in Settings → Plan.",
            )
        subdomain = validate_subdomain(subdomain)
        if await _subdomain_taken(db, subdomain, exclude_agency_id=agency.id):
            raise HTTPException(status.HTTP_409_CONFLICT, "That subdomain is already taken")

    old = agency.subdomain
    agency.subdomain = subdomain
    try:
        await db.commit()
    except IntegrityError:
        # Lost a race to someone else claiming the same subdomain between
        # our uniqueness check above and the commit.
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "That subdomain is already taken") from None
    await db.refresh(agency)

    if old != subdomain:
        await activity_service.log_agency_activity(
            db,
            agency.id,
            category=CATEGORY_TEAM,
            event_type="agency_subdomain_changed",
            summary=(
                (
                    f"{actor.full_name} set the agency subdomain to “{subdomain}”"
                    if subdomain
                    else f"{actor.full_name} removed the agency subdomain"
                )
                if actor
                else (f"Subdomain set to “{subdomain}”" if subdomain else "Subdomain removed")
            ),
            actor=actor,
        )
    return agency


async def get_agency_by_subdomain(db: AsyncSession, subdomain: str) -> Agency | None:
    """Resolves a subdomain to its agency for the public branding endpoint
    — but only while the agency's *current* plan still qualifies. A
    downgrade below SUBDOMAIN_MIN_PLAN leaves the row (and its reservation)
    intact but stops it from resolving, so visitors get a plain 404 instead
    of a stale branded page."""
    candidate = subdomain.strip().lower()
    result = await db.execute(select(Agency).where(Agency.subdomain == candidate))
    agency = result.scalar_one_or_none()
    if agency is None or agency.deletion_scheduled_for is not None:
        return None
    if not await billing_service.agency_plan_at_least(db, agency.id, SUBDOMAIN_MIN_PLAN):
        return None
    return agency


# ---- Plan limits --------------------------------------------------------
# The owned-agency cap comes from the owner's most generous plan across the
# agencies they already own (billing/service.py::max_owned_agencies_for);
# a brand-new account with no agencies gets the Free plan's cap.
# create_agency_with_owner calls this on every creation path.
async def _check_can_create_agency(db: AsyncSession, owner: User) -> None:
    limit = await billing_service.max_owned_agencies_for(db, owner)
    if limit is None:
        return
    owned = await db.execute(
        select(func.count())
        .select_from(AgencyMember)
        .join(Agency, Agency.id == AgencyMember.agency_id)
        .where(
            AgencyMember.user_id == owner.id,
            AgencyMember.role == ROLE_OWNER,
            Agency.deletion_scheduled_for.is_(None),
        )
    )
    if int(owned.scalar_one()) >= limit:
        raise HTTPException(
            status.HTTP_402_PAYMENT_REQUIRED,
            f"Your plan allows {limit} owned {'agency' if limit == 1 else 'agencies'}. "
            "Upgrade an existing agency's plan in Settings → Plan to create more.",
        )


# A client-portal contact should never end up with staff access, even via a
# stale invite link or a direct API call — see onboarding/layout.tsx's
# matching frontend guard. create_agency_with_owner calls this on every
# creation path, same as _check_can_create_agency above.
async def _check_not_a_portal_contact(db: AsyncSession, owner: User) -> None:
    result = await db.execute(select(ClientContact.id).where(ClientContact.user_id == owner.id).limit(1))
    if result.scalar_one_or_none() is not None:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "This account already has client-portal access and can't create an agency"
        )


# Creates an agency and makes the given user its owner, in one transaction.
async def create_agency_with_owner(db: AsyncSession, *, owner: User, name: str) -> Agency:
    await _check_not_a_portal_contact(db, owner)
    await _check_can_create_agency(db, owner)
    slug = await _generate_unique_slug(db, name)
    agency = Agency(name=name, slug=slug)
    db.add(agency)
    await db.flush()  # populate agency.id before creating the membership row

    db.add(AgencyMember(agency_id=agency.id, user_id=owner.id, role=ROLE_OWNER))
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Could not create agency, please try again") from None

    await db.refresh(agency)

    await activity_service.log_agency_activity(
        db,
        agency.id,
        category=CATEGORY_TEAM,
        event_type="agency_created",
        summary=f"{owner.full_name} created {agency.name}",
        actor=owner,
    )
    return agency


# All agencies the given user is a member of, paired with their role in
# each and whether the agency has a logo (for the header / org switcher),
# oldest membership first — this order is what the frontend falls back to as
# the "current" agency when no preference cookie is set, so it needs to be
# stable across requests.
async def get_agencies_for_user(db: AsyncSession, user: User) -> list[tuple[Agency, str, str | None]]:
    result = await db.execute(
        select(Agency, AgencyMember.role, AgencyProfile.logo_storage_path)
        .join(AgencyMember, AgencyMember.agency_id == Agency.id)
        .outerjoin(AgencyProfile, AgencyProfile.agency_id == Agency.id)
        .where(AgencyMember.user_id == user.id, Agency.deletion_scheduled_for.is_(None))
        .order_by(AgencyMember.created_at)
    )
    return [(agency, role, logo_path) for agency, role, logo_path in result.all()]


# Renames an agency. Slug is intentionally left untouched — regenerating it
# on every rename would silently break any links or bookmarks built on it.
async def update_agency(db: AsyncSession, agency: Agency, *, name: str, actor: User | None = None) -> Agency:
    old_name = agency.name
    agency.name = name
    await db.commit()
    await db.refresh(agency)

    if old_name != name:
        await activity_service.log_agency_activity(
            db,
            agency.id,
            category=CATEGORY_TEAM,
            event_type="agency_renamed",
            summary=(
                f"{actor.full_name} renamed the agency from “{old_name}” to “{name}”"
                if actor
                else f"Renamed from “{old_name}” to “{name}”"
            ),
            actor=actor,
        )
    return agency


# ---- Profile (branding / about / policies) --------------------------------


async def get_or_create_agency_profile(db: AsyncSession, agency: Agency) -> AgencyProfile:
    return await get_or_create(db, AgencyProfile, agency_id=agency.id)


# Full replace of the editable text fields — the settings forms always submit
# every field they own together, same "full replace" pattern as update_client.
async def update_agency_profile(db: AsyncSession, agency: Agency, *, data: dict) -> AgencyProfile:
    profile = await get_or_create_agency_profile(db, agency)
    for field, value in data.items():
        setattr(profile, field, value)
    await db.commit()
    await db.refresh(profile)
    return profile


# Stores a logo or cover image (core/storage.py) and records the path/mime
# on the profile. Removes the previous file so re-uploads don't pile up.
# Storage layout: agencies/{agency_id}/{kind}_{uuid}{ext}.
async def save_agency_image(
    db: AsyncSession, agency: Agency, *, kind: str, content: bytes, mime_type: str
) -> AgencyProfile:
    validate_image(content, mime_type)
    profile = await get_or_create_agency_profile(db, agency)

    path_attr = f"{kind}_storage_path"
    mime_attr = f"{kind}_mime_type"
    old_path: str | None = getattr(profile, path_attr)

    stored_path = await storage.save(
        "agencies",
        f"{agency.id}/{kind}_{uuid.uuid4().hex}{IMAGE_EXTENSIONS[mime_type]}",
        content,
        content_type=mime_type,
    )

    setattr(profile, path_attr, stored_path)
    setattr(profile, mime_attr, mime_type)
    await db.commit()
    await db.refresh(profile)

    if old_path and old_path != stored_path:
        await storage.delete(old_path)
    return profile


async def clear_agency_image(db: AsyncSession, agency: Agency, *, kind: str) -> AgencyProfile:
    profile = await get_or_create_agency_profile(db, agency)
    old_path: str | None = getattr(profile, f"{kind}_storage_path")
    setattr(profile, f"{kind}_storage_path", None)
    setattr(profile, f"{kind}_mime_type", None)
    await db.commit()
    await db.refresh(profile)
    if old_path:
        await storage.delete(old_path)
    return profile


# ---- Client portal branding ------------------------------------------


async def get_or_create_client_branding(db: AsyncSession, client: AgencyClient) -> ClientPortalBranding:
    return await get_or_create(db, ClientPortalBranding, client_id=client.id)


# Partial patch — only the fields the request actually sent (see
# ClientBrandingUpdate / update_agency_profile's matching pattern).
async def update_client_branding(db: AsyncSession, client: AgencyClient, *, data: dict) -> ClientPortalBranding:
    branding = await get_or_create_client_branding(db, client)
    for field, value in data.items():
        setattr(branding, field, value)
    await db.commit()
    await db.refresh(branding)
    return branding


# Storage layout: agencies/clients/{client_id}/logo_{uuid}{ext} — nested
# under the agency upload area rather than an area of its own. Reuses the
# shared image validation/extension helpers in core.images.
async def save_client_logo(
    db: AsyncSession, client: AgencyClient, *, content: bytes, mime_type: str
) -> ClientPortalBranding:
    validate_image(content, mime_type)
    branding = await get_or_create_client_branding(db, client)
    old_path = branding.logo_storage_path

    stored_path = await storage.save(
        "agencies",
        f"clients/{client.id}/logo_{uuid.uuid4().hex}{IMAGE_EXTENSIONS[mime_type]}",
        content,
        content_type=mime_type,
    )

    branding.logo_storage_path = stored_path
    branding.logo_mime_type = mime_type
    await db.commit()
    await db.refresh(branding)

    if old_path and old_path != stored_path:
        await storage.delete(old_path)
    return branding


async def clear_client_logo(db: AsyncSession, client: AgencyClient) -> ClientPortalBranding:
    branding = await get_or_create_client_branding(db, client)
    old_path = branding.logo_storage_path
    branding.logo_storage_path = None
    branding.logo_mime_type = None
    await db.commit()
    await db.refresh(branding)
    if old_path:
        await storage.delete(old_path)
    return branding


# ---- Members ----


# Every member of an agency, each paired with their user record and privacy
# settings (may be None — the row is created lazily), oldest membership first.
# The router applies the privacy gating; this just gathers the data.
async def list_agency_members(
    db: AsyncSession, agency_id: uuid.UUID
) -> list[tuple[AgencyMember, User, UserPrivacySettings | None, UserProfile | None]]:
    result = await db.execute(
        select(AgencyMember, User, UserPrivacySettings, UserProfile)
        .join(User, User.id == AgencyMember.user_id)
        .outerjoin(UserPrivacySettings, UserPrivacySettings.user_id == User.id)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(AgencyMember.agency_id == agency_id)
        .order_by(AgencyMember.created_at)
    )
    return [(member, user, privacy, profile) for member, user, privacy, profile in result.all()]


# Owner/admin edit of a membership's agency-scoped fields (see the team-page
# member drawer). A full replace of the two fields it owns.
async def update_member_details(
    db: AsyncSession,
    member: AgencyMember,
    *,
    title: str | None,
    admin_notes: str | None,
    actor: User | None = None,
) -> AgencyMember:
    member.title = title
    member.admin_notes = admin_notes
    await db.commit()
    await db.refresh(member)

    target = await db.get(User, member.user_id)
    await activity_service.log_agency_activity(
        db,
        member.agency_id,
        category=CATEGORY_TEAM,
        event_type="member_details_updated",
        visibility=VISIBILITY_ADMIN,
        summary=(
            f"{actor.full_name} updated the agency title/notes for {target.full_name if target else 'a member'}"
            if actor
            else f"Agency title/notes updated for {target.full_name if target else 'a member'}"
        ),
        actor=actor,
        target_type="user",
        target_id=member.user_id,
        target_name=target.full_name if target else None,
    )
    return member


async def get_agency_member_or_404(db: AsyncSession, agency_id: uuid.UUID, member_id: uuid.UUID) -> AgencyMember:
    result = await db.execute(
        select(AgencyMember).where(AgencyMember.id == member_id, AgencyMember.agency_id == agency_id)
    )
    member = result.scalar_one_or_none()
    if member is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Member not found")
    return member


# Same joined shape as list_agency_members, for the teammate profile page —
# fetches one member without pulling the whole roster.
async def get_agency_member_with_user_or_404(
    db: AsyncSession, agency_id: uuid.UUID, member_id: uuid.UUID
) -> tuple[AgencyMember, User, UserPrivacySettings | None, UserProfile | None]:
    result = await db.execute(
        select(AgencyMember, User, UserPrivacySettings, UserProfile)
        .join(User, User.id == AgencyMember.user_id)
        .outerjoin(UserPrivacySettings, UserPrivacySettings.user_id == User.id)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(AgencyMember.id == member_id, AgencyMember.agency_id == agency_id)
    )
    row = result.one_or_none()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Member not found")
    return row


async def _count_owners(db: AsyncSession, agency_id: uuid.UUID) -> int:
    result = await db.execute(
        select(func.count())
        .select_from(AgencyMember)
        .where(AgencyMember.agency_id == agency_id, AgencyMember.role == ROLE_OWNER)
    )
    return result.scalar_one()


# Changes a member's role. Guards against demoting the agency's last owner,
# which would leave it with no one able to do owner-only things (like delete
# it, or promote someone else back to owner).
async def update_member_role(
    db: AsyncSession, member: AgencyMember, *, role: str, actor: User | None = None
) -> AgencyMember:
    if member.role == ROLE_OWNER and role != ROLE_OWNER and await _count_owners(db, member.agency_id) <= 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "An agency must have at least one owner")
    old_role = member.role
    member.role = role
    await db.commit()
    await db.refresh(member)

    if old_role != role:
        target = await db.get(User, member.user_id)
        name = target.full_name if target else "a member"
        await activity_service.log_agency_activity(
            db,
            member.agency_id,
            category=CATEGORY_TEAM,
            event_type="member_role_changed",
            visibility=VISIBILITY_ADMIN,
            summary=(
                f"{actor.full_name} changed {name}'s role from {old_role} to {role}"
                if actor
                else f"{name}'s role changed from {old_role} to {role}"
            ),
            actor=actor,
            target_type="user",
            target_id=member.user_id,
            target_name=target.full_name if target else None,
        )
    return member


# Removes a member from the agency. Self-removal is deliberately rejected —
# "leave an agency" is a distinct, self-directed action this doesn't cover —
# and, like update_member_role, the last owner can't be removed.
async def remove_agency_member(db: AsyncSession, member: AgencyMember, *, requested_by: User) -> None:
    if member.user_id == requested_by.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You can't remove yourself from the agency")
    if member.role == ROLE_OWNER and await _count_owners(db, member.agency_id) <= 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "An agency must have at least one owner")

    target = await db.get(User, member.user_id)
    agency_id = member.agency_id
    await db.delete(member)
    await db.commit()

    await activity_service.log_agency_activity(
        db,
        agency_id,
        category=CATEGORY_TEAM,
        event_type="member_removed",
        visibility=VISIBILITY_ADMIN,
        summary=f"{requested_by.full_name} removed {target.full_name if target else 'a member'} from the agency",
        actor=requested_by,
        target_type="user",
        target_id=target.id if target else None,
        target_name=target.full_name if target else None,
    )


# ---- Invitations ----


async def _is_already_member(db: AsyncSession, agency_id: uuid.UUID, email: str) -> bool:
    result = await db.execute(
        select(AgencyMember.id)
        .join(User, User.id == AgencyMember.user_id)
        .where(AgencyMember.agency_id == agency_id, func.lower(User.email) == email.lower())
        .limit(1)
    )
    return result.scalar_one_or_none() is not None


# ---- Team size (plan limit) ----
# A plan's max_team_members counts current members plus still-pending,
# unexpired invitations — an invite is a reserved seat, otherwise a Free
# agency could send unlimited invites and only hit the cap on acceptance.


async def count_team_seats(db: AsyncSession, agency_id: uuid.UUID) -> int:
    members = await db.execute(
        select(func.count()).select_from(AgencyMember).where(AgencyMember.agency_id == agency_id)
    )
    pending = await db.execute(
        select(func.count())
        .select_from(AgencyInvitation)
        .where(
            AgencyInvitation.agency_id == agency_id,
            AgencyInvitation.status == INVITATION_PENDING,
            AgencyInvitation.expires_at > datetime.now(UTC),
        )
    )
    return int(members.scalar_one()) + int(pending.scalar_one())


async def _check_can_add_team_seat(db: AsyncSession, agency: Agency) -> None:
    limits = await billing_service.get_plan_limits(db, agency.id)
    billing_service.assert_within_limit(
        await count_team_seats(db, agency.id),
        limits.max_team_members,
        resource="team members (including pending invites)",
        plan_name=limits.name,
    )


# Invites someone to an agency by email. Re-issues (rather than duplicates) an
# existing pending invite to the same address, so re-sending doesn't pile up
# rows. Returns the raw token alongside the record — it's never persisted, so
# this is the only place the caller (the router, to email it out) can get it.
async def create_invitation(
    db: AsyncSession, agency: Agency, *, email: str, role: str, invited_by: User
) -> tuple[AgencyInvitation, str]:
    if await _is_already_member(db, agency.id, email):
        raise HTTPException(status.HTTP_409_CONFLICT, "That person is already a member of this agency")

    result = await db.execute(
        select(AgencyInvitation).where(
            AgencyInvitation.agency_id == agency.id,
            AgencyInvitation.email == email,
            AgencyInvitation.status == INVITATION_PENDING,
        )
    )
    invitation = result.scalar_one_or_none()

    raw_token = generate_opaque_token()
    expires_at = datetime.now(UTC) + timedelta(days=INVITATION_EXPIRE_DAYS)

    # A re-issued live invite keeps its seat; a new one (or reviving an
    # expired one, which count_team_seats no longer counts) takes another.
    if invitation is None or invitation.expires_at <= datetime.now(UTC):
        await _check_can_add_team_seat(db, agency)

    if invitation is None:
        invitation = AgencyInvitation(
            agency_id=agency.id,
            email=email,
            role=role,
            invited_by_id=invited_by.id,
            token_hash=hash_token(raw_token),
            status=INVITATION_PENDING,
            expires_at=expires_at,
        )
        db.add(invitation)
    else:
        invitation.role = role
        invitation.invited_by_id = invited_by.id
        invitation.token_hash = hash_token(raw_token)
        invitation.expires_at = expires_at

    await db.commit()
    await db.refresh(invitation)
    return invitation, raw_token


# Invitations for an agency, paired with who sent each one, most recently
# sent first. Pending only by default (that's what you act on); include_all
# also returns accepted / revoked ones for the history view.
async def list_invitations(
    db: AsyncSession, agency_id: uuid.UUID, *, include_all: bool = False
) -> list[tuple[AgencyInvitation, User]]:
    query = (
        select(AgencyInvitation, User)
        .join(User, User.id == AgencyInvitation.invited_by_id)
        .where(AgencyInvitation.agency_id == agency_id)
        .order_by(AgencyInvitation.created_at.desc())
    )
    if not include_all:
        query = query.where(AgencyInvitation.status == INVITATION_PENDING)
    result = await db.execute(query)
    return [(invitation, inviter) for invitation, inviter in result.all()]


# Re-issues a pending invitation's token + expiry and hands back the fresh raw
# token so the router can email it (and surface a copy-able link). Reuses
# create_invitation's reissue path.
async def resend_invitation(
    db: AsyncSession, agency: Agency, invitation: AgencyInvitation, *, invited_by: User
) -> tuple[AgencyInvitation, str]:
    if invitation.status != INVITATION_PENDING:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a pending invitation can be resent")
    return await create_invitation(db, agency, email=invitation.email, role=invitation.role, invited_by=invited_by)


async def get_agency_invitation_or_404(
    db: AsyncSession, agency_id: uuid.UUID, invitation_id: uuid.UUID
) -> AgencyInvitation:
    result = await db.execute(
        select(AgencyInvitation).where(AgencyInvitation.id == invitation_id, AgencyInvitation.agency_id == agency_id)
    )
    invitation = result.scalar_one_or_none()
    if invitation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")
    return invitation


# Soft-cancels an invite (rather than deleting it) so there's a record it was
# sent and then withdrawn, not just silently gone.
async def revoke_invitation(db: AsyncSession, invitation: AgencyInvitation) -> None:
    invitation.status = INVITATION_REVOKED
    await db.commit()


async def _get_valid_invitation(db: AsyncSession, raw_token: str) -> AgencyInvitation:
    """Looks up a still-pending, non-expired invitation by its raw token. Deliberately
    doesn't distinguish "not found" from "expired" from "already used" in the error —
    same reasoning as auth/service.py's _peek_token for password-reset-style tokens."""
    result = await db.execute(select(AgencyInvitation).where(AgencyInvitation.token_hash == hash_token(raw_token)))
    invitation = result.scalar_one_or_none()
    if invitation is None or invitation.status != INVITATION_PENDING or invitation.expires_at < datetime.now(UTC):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This invitation link is invalid or has expired")
    agency = await db.get(Agency, invitation.agency_id)
    if agency is None or agency.deletion_scheduled_for is not None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This invitation link is invalid or has expired")
    return invitation


# Resolves a token to what an unauthenticated visitor should see before
# deciding to log in and accept — doesn't consume the invitation.
async def preview_invitation(db: AsyncSession, raw_token: str) -> tuple[AgencyInvitation, Agency, User]:
    invitation = await _get_valid_invitation(db, raw_token)
    agency = await db.get(Agency, invitation.agency_id)
    inviter = await db.get(User, invitation.invited_by_id)
    assert agency is not None and inviter is not None  # FK guarantees both still exist
    return invitation, agency, inviter


# Consumes an invitation, creating the accepting user's membership. The
# accepting account's email must match the invited address — otherwise
# anyone who got hold of the link (e.g. forwarded by mistake) could join
# under their own account instead of the intended recipient's.
async def accept_invitation(db: AsyncSession, raw_token: str, *, accepting_user: User) -> tuple[Agency, str]:
    invitation = await _get_valid_invitation(db, raw_token)

    if invitation.email.lower() != accepting_user.email.lower():
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This invitation was sent to a different email address")

    return await _accept(db, invitation, accepting_user=accepting_user)


async def list_my_invitations(db: AsyncSession, user: User) -> list[tuple[AgencyInvitation, Agency, User]]:
    """Pending invitations sent to this person's (verified) email, with each
    agency and inviter, newest first. This is how someone who signed up
    without going through the emailed link, or who verified their email and
    then lost the link, still finds the team that invited them instead of
    creating an agency of their own."""
    if not user.is_verified:
        return []
    inviter = aliased(User)
    result = await db.execute(
        select(AgencyInvitation, Agency, inviter)
        .join(Agency, Agency.id == AgencyInvitation.agency_id)
        .join(inviter, inviter.id == AgencyInvitation.invited_by_id)
        .where(
            func.lower(AgencyInvitation.email) == user.email.lower(),
            AgencyInvitation.status == INVITATION_PENDING,
            AgencyInvitation.expires_at >= datetime.now(UTC),
            Agency.deletion_scheduled_for.is_(None),
        )
        .order_by(AgencyInvitation.created_at.desc())
    )
    return [(invitation, agency, sender) for invitation, agency, sender in result.all()]


async def accept_my_invitation(
    db: AsyncSession, invitation_id: uuid.UUID, *, accepting_user: User
) -> tuple[Agency, str]:
    """Accepts one of ``list_my_invitations`` by id. No token is needed: a
    verified account on the invited address proves the same thing the
    emailed link does. Anything else reads as not found, as for tokens."""
    for invitation, _agency, _inviter in await list_my_invitations(db, accepting_user):
        if invitation.id == invitation_id:
            return await _accept(db, invitation, accepting_user=accepting_user)
    raise HTTPException(status.HTTP_404_NOT_FOUND, "This invitation is no longer available")


async def _accept(db: AsyncSession, invitation: AgencyInvitation, *, accepting_user: User) -> tuple[Agency, str]:
    """Consumes a validated invitation for its (matching) recipient."""
    if not await _is_already_member(db, invitation.agency_id, accepting_user.email):
        db.add(AgencyMember(agency_id=invitation.agency_id, user_id=accepting_user.id, role=invitation.role))

    invitation.status = INVITATION_ACCEPTED
    invitation.accepted_at = datetime.now(UTC)
    await db.commit()

    agency = await db.get(Agency, invitation.agency_id)
    assert agency is not None

    # Let whoever sent the invite know it landed.
    article = "an" if invitation.role == "admin" else "a"
    await notifications_service.notify(
        db,
        user_id=invitation.invited_by_id,
        category=NOTIFY_CATEGORY_TEAM,
        event_type=NOTIFY_EVENT_INVITE_ACCEPTED,
        title=f"{accepting_user.full_name} joined {agency.name}",
        body=f"They accepted your invitation and are now {article} {invitation.role}.",
        link="/team",
        agency_id=agency.id,
        actor=accepting_user,
    )
    await activity_service.log_agency_activity(
        db,
        agency.id,
        category=CATEGORY_TEAM,
        event_type="member_joined",
        summary=f"{accepting_user.full_name} joined the agency as {article} {invitation.role}",
        actor=accepting_user,
        target_type="user",
        target_id=accepting_user.id,
        target_name=accepting_user.full_name,
    )
    return agency, invitation.role


# ---- Clients -------------------------------------------------------------


async def _client_slug_taken(db: AsyncSession, agency_id: uuid.UUID, slug: str) -> bool:
    result = await db.execute(
        select(AgencyClient.id).where(AgencyClient.agency_id == agency_id, AgencyClient.slug == slug)
    )
    return result.scalar_one_or_none() is not None


async def generate_client_slugs(db: AsyncSession, agency_id: uuid.UUID, names: list[str]) -> list[str]:
    """Unique slugs for several new clients at once (bulk import) — one query
    for the taken slugs, then deduped in memory, since per-name lookups can't
    see the other not-yet-saved rows in the same batch."""
    result = await db.execute(select(AgencyClient.slug).where(AgencyClient.agency_id == agency_id))
    taken = set(result.scalars().all())
    slugs: list[str] = []
    for name in names:
        base = _slugify(name)
        slug, suffix = base, 2
        while slug in taken:
            slug = f"{base}-{suffix}"
            suffix += 1
        taken.add(slug)
        slugs.append(slug)
    return slugs


async def _generate_unique_client_slug(db: AsyncSession, agency_id: uuid.UUID, name: str) -> str:
    base = _slugify(name)
    slug = base
    suffix = 2
    while await _client_slug_taken(db, agency_id, slug):
        slug = f"{base}-{suffix}"
        suffix += 1
    return slug


# The plan's client cap (billing/models.py::PLANS) applies to the agency's
# active clients. create_client calls this on every creation path.
async def _check_can_create_client(db: AsyncSession, agency: Agency) -> None:
    limits = await billing_service.get_plan_limits(db, agency.id)
    active = await db.execute(
        select(func.count())
        .select_from(AgencyClient)
        .where(AgencyClient.agency_id == agency.id, AgencyClient.is_active.is_(True))
    )
    billing_service.assert_within_limit(
        int(active.scalar_one()), limits.max_clients, resource="clients", plan_name=limits.name
    )


# Creates a client under the given agency. Contact fields are all optional —
# a client can be jotted down with just a name and filled in later.
async def create_client(
    db: AsyncSession,
    agency: Agency,
    *,
    name: str,
    primary_contact_name: str | None,
    primary_contact_email: str | None,
    primary_contact_phone: str | None,
    website: str | None,
    notes: str | None,
    billing_email: str | None = None,
    billing_address: str | None = None,
) -> AgencyClient:
    await _check_can_create_client(db, agency)
    slug = await _generate_unique_client_slug(db, agency.id, name)
    client = AgencyClient(
        agency_id=agency.id,
        name=name,
        slug=slug,
        primary_contact_name=primary_contact_name,
        primary_contact_email=primary_contact_email,
        primary_contact_phone=primary_contact_phone,
        website=website,
        notes=notes,
        billing_email=billing_email,
        billing_address=billing_address,
    )
    db.add(client)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Could not create client, please try again") from None

    await db.refresh(client)
    return client


# Every client of an agency, active ones first and alphabetical within each
# group — the common case is scanning for a name, and archived clients are
# reference material rather than what you're usually looking for.
async def list_clients(db: AsyncSession, agency_id: uuid.UUID) -> list[AgencyClient]:
    result = await db.execute(
        select(AgencyClient)
        .where(AgencyClient.agency_id == agency_id)
        .order_by(AgencyClient.is_active.desc(), AgencyClient.name)
    )
    return list(result.scalars().all())


async def get_client_or_404(db: AsyncSession, agency_id: uuid.UUID, client_id: uuid.UUID) -> AgencyClient:
    result = await db.execute(
        select(AgencyClient).where(AgencyClient.id == client_id, AgencyClient.agency_id == agency_id)
    )
    client = result.scalar_one_or_none()
    if client is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Client not found")
    return client


# Updates a client's details. A full replace, like update_agency — the slug
# is deliberately left untouched even if the name changes, for the same
# reason: regenerating it would silently break any links built on it.
async def update_client(
    db: AsyncSession,
    client: AgencyClient,
    *,
    name: str,
    primary_contact_name: str | None,
    primary_contact_email: str | None,
    primary_contact_phone: str | None,
    website: str | None,
    notes: str | None,
    billing_email: str | None = None,
    billing_address: str | None = None,
) -> AgencyClient:
    client.name = name
    client.primary_contact_name = primary_contact_name
    client.primary_contact_email = primary_contact_email
    client.primary_contact_phone = primary_contact_phone
    client.website = website
    client.notes = notes
    client.billing_email = billing_email
    client.billing_address = billing_address
    await db.commit()
    await db.refresh(client)
    return client


# Archives or restores a client — kept separate from update_client so the
# quick action in the client table doesn't need the full edit form's data.
async def set_client_active(db: AsyncSession, client: AgencyClient, *, is_active: bool) -> AgencyClient:
    client.is_active = is_active
    await db.commit()
    await db.refresh(client)
    return client


# Permanently deletes a client. Distinct from archiving (set_client_active,
# reversible) — this is the "actually gone" action, so it's gated to
# owner/admin at the router level, same as deleting the agency itself.
# projects.client_id and invoices.client_id have no ON DELETE on their FKs, so
# a client with either raises an IntegrityError here instead of silently
# taking them with it — caught and turned into a message pointing at the
# actual next step.
async def delete_client(db: AsyncSession, client: AgencyClient) -> None:
    client_id = client.id
    await db.delete(client)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This client still has projects or invoices — reassign or delete those first",
        ) from None
    # ClientPortalBranding cascades in the DB; only its uploaded logo file
    # (if any) needs a manual cleanup, same as delete_agency's images.
    await storage.delete_prefix("agencies", f"clients/{client_id}")
