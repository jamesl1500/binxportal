import uuid
from datetime import date, datetime

from pydantic import BaseModel, EmailStr, Field

# ---- Portal (the client-facing side) --------------------------------------


class PortalAgencyRead(BaseModel):
    """The agency, as a client sees it — name + branding only, nothing internal."""

    id: uuid.UUID
    name: str
    has_logo: bool = False
    logo_version: str | None = None
    brand_color: str | None = None
    # Whether this agency can accept real online invoice payments (Stripe
    # Connect onboarding complete) — gates PayInvoiceButton on the frontend.
    stripe_charges_enabled: bool = False


class PortalClientRead(BaseModel):
    id: uuid.UUID
    name: str
    # This client's own portal branding, layered over the agency's — see
    # agencies.service::get_or_create_client_branding. None of these being set
    # is the normal case; the portal falls back to PortalAgencyRead's own
    # brand_color/logo (and the app default beyond that).
    has_logo: bool = False
    logo_version: str | None = None
    primary_color: str | None = None
    accent_color: str | None = None
    welcome_message: str | None = None


class PortalContactRead(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    full_name: str
    # None only in a staff preview as a newly invited contact (see
    # PortalPreviewRead), who has no account — and so no email — yet.
    email: EmailStr | None
    title: str | None
    is_primary: bool


class PortalPreviewRead(BaseModel):
    """Set on /portal/context when a staff member is previewing the portal
    ("View portal as client"); every portal read is then read-only."""

    # The contact being previewed; None = as a newly invited contact would
    # see it (the contact block then carries placeholder ids).
    contact_id: uuid.UUID | None
    staff_name: str
    # The previewed contact's own onboarding state (the portal-* ids of
    # their tutorial progress), so the home checklist matches theirs. Empty
    # for a new contact.
    dismissed_popups: list[str]


class PortalPreviewContactRead(BaseModel):
    id: uuid.UUID
    full_name: str
    email: EmailStr
    title: str | None
    is_primary: bool


class PortalPreviewOptionsRead(BaseModel):
    """Who a staff member can preview a client's portal as."""

    client_id: uuid.UUID
    client_name: str
    # The primary contact, else the first one; None when the client has no
    # contacts yet (the preview is then as a newly invited contact).
    default_contact_id: uuid.UUID | None
    contacts: list[PortalPreviewContactRead]


class PortalPreviewStart(BaseModel):
    """Starting (or switching) a staff preview. Neither field = the default
    contact (see PortalPreviewOptionsRead.default_contact_id); a contact id
    that isn't this client's falls back to the default too."""

    contact_id: uuid.UUID | None = None
    as_new_contact: bool = False


class PortalPreviewStartRead(PortalPreviewOptionsRead):
    # Who the preview is as — what binx-web puts in its preview cookie.
    # None = a newly invited contact.
    contact_id: uuid.UUID | None


class PortalMembershipRead(BaseModel):
    """One (agency, client) the signed-in user is a portal contact for."""

    agency: PortalAgencyRead
    client: PortalClientRead


class PortalContextRead(BaseModel):
    """Everything the portal shell needs on load: the active membership plus
    the full list (for a future switcher — the skeleton renders the first)."""

    agency: PortalAgencyRead
    client: PortalClientRead
    contact: PortalContactRead
    memberships: list[PortalMembershipRead]
    preview: PortalPreviewRead | None = None


class PortalProgress(BaseModel):
    total_tasks: int
    done_tasks: int
    percent: int  # 0–100, done / total (0 when there are no tasks)


class PortalProjectRead(BaseModel):
    id: uuid.UUID
    name: str
    status: str
    description: str | None
    start_date: date | None
    due_date: date | None
    progress: PortalProgress


class PortalBoardColumn(BaseModel):
    name: str
    position: int
    task_count: int


class PortalProjectDetailRead(PortalProjectRead):
    columns: list[PortalBoardColumn]


# The read-only task board (GET /portal/projects/{id}/board) — same trimming
# as everywhere else in this file: title/description/due date only, no
# assignee (an internal staff member) and no comments.
class PortalTaskRead(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None
    due_date: date | None
    position: int


class PortalTaskListRead(BaseModel):
    id: uuid.UUID
    name: str
    position: int
    tasks: list[PortalTaskRead]


class PortalTeamProjectRead(BaseModel):
    """One of the client's projects a team member is on, with the custom
    project role they hold there ("Project Manager"), if any."""

    id: uuid.UUID
    name: str
    role_name: str | None
    role_color: str | None


class PortalTeamMemberRead(BaseModel):
    """An agency team member, as the client sees them on "My Team" (GET
    /portal/team) — only people assigned to one of this client's projects.
    `email`/`phone` are None when the member has chosen not to share them
    (see service.list_portal_team). Photo bytes come from
    GET /portal/team/{user_id}/avatar (proxied)."""

    user_id: uuid.UUID
    full_name: str
    job_title: str | None
    email: str | None
    phone: str | None
    has_avatar: bool
    avatar_version: str | None
    projects: list[PortalTeamProjectRead]


class PortalPendingKickoffRead(BaseModel):
    """A sent kickoff still waiting on the client's answers — just enough
    for the portal to invite them in (the questions themselves come from
    GET /portal/projects/{id}/kickoff once they open it)."""

    id: uuid.UUID
    project_id: uuid.UUID
    project_name: str
    title: str
    intro_message: str | None
    question_count: int
    required_count: int
    sent_at: datetime | None
    last_nudged_at: datetime | None


# ---- Staff side: managing a client's portal contacts ---------------------


class ClientContactInvitationCreate(BaseModel):
    email: EmailStr
    title: str | None = Field(default=None, max_length=255)


class ClientContactRead(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    full_name: str
    email: EmailStr
    title: str | None
    is_primary: bool
    joined_at: datetime


class ClientInvitationRead(BaseModel):
    id: uuid.UUID
    client_id: uuid.UUID
    agency_id: uuid.UUID
    email: EmailStr
    status: str
    invited_by_name: str
    created_at: datetime
    expires_at: datetime
    is_expired: bool = False
    accept_url: str | None = None


class ClientInvitationAccept(BaseModel):
    token: str


class ClientInvitationResendRequest(BaseModel):
    """An invitee asking for their invitation email again (POST
    /portal/invitations/resend). ``agency_id`` is set when they picked the
    agency from the name suggestions; otherwise the name is matched exactly."""

    email: EmailStr
    agency_name: str = Field(min_length=1, max_length=255)
    agency_id: uuid.UUID | None = None


class ClientInvitationResendResponse(BaseModel):
    message: str


class PortalAgencyMatch(BaseModel):
    """One suggestion in the unauthenticated agency-name search (GET
    /portal/agencies/search). Deliberately just enough to pick the right
    agency — nothing else about it is public."""

    id: uuid.UUID
    name: str


class ClientInvitationPreview(BaseModel):
    """What an unauthenticated visitor sees before logging in to accept."""

    agency_name: str
    client_name: str
    invited_by_name: str
    email: EmailStr
