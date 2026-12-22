import json
import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core import storage
from binx_api.core.config import get_settings
from binx_api.core.database import get_or_create
from binx_api.core.images import IMAGE_EXTENSIONS, image_version, validate_image
from binx_api.core.security import hash_password, verify_password
from binx_api.modules.activity import service as activity_service
from binx_api.modules.users.models import (
    User,
    UserAppearanceSettings,
    UserDashboardLayout,
    UserNotificationSettings,
    UserPrivacySettings,
    UserProfile,
    UserTutorialProgress,
)
from binx_api.modules.users.schemas import (
    DASHBOARD_WIDGET_IDS,
    PROJECT_DASHBOARD_DEFAULT_HIDDEN,
    PROJECT_DASHBOARD_DEFAULT_WIDE,
    PROJECT_DASHBOARD_WIDGET_IDS,
)

settings = get_settings()


# Get user by ID
async def get_user_by_id(db: AsyncSession, user_id: uuid.UUID) -> User | None:
    return await db.get(User, user_id)


# Get user by email
async def get_user_by_email(db: AsyncSession, email: str) -> User | None:
    """Ignores case: people type their address however their keyboard
    capitalises it. The unique constraint doesn't, so older accounts may differ
    only by case; the exact match wins, and each can still sign in."""
    return await db.scalar(
        select(User)
        .where(func.lower(User.email) == email.lower())
        .order_by((User.email == email).desc(), User.created_at)
        .limit(1)
    )


# Get user by user name
async def get_user_by_user_name(db: AsyncSession, user_name: str) -> User | None:
    result = await db.execute(select(User).where(User.user_name == user_name))
    return result.scalar_one_or_none()


# Create a new user
async def create_user(db: AsyncSession, *, user_name: str, email: str, full_name: str, password: str) -> User:
    user = User(
        user_name=user_name,
        email=email,
        full_name=full_name,
        hashed_password=hash_password(password),
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


# Update the current user's profile. Only overwrites fields that were
# actually provided, so a partial update leaves the rest untouched.
async def update_user_profile(
    db: AsyncSession,
    user: User,
    *,
    full_name: str | None = None,
    phone_number: str | None = None,
    job_title: str | None = None,
    summary: str | None = None,
) -> User:
    if full_name is not None:
        user.full_name = full_name
    if phone_number is not None:
        user.phone_number = phone_number
    if job_title is not None:
        user.job_title = job_title
    if summary is not None:
        user.summary = summary
    await db.commit()
    await db.refresh(user)
    return user


# Get the current user's notification settings, creating a default row on
# first access so existing users don't need a migration backfill.
async def get_notification_settings(db: AsyncSession, user: User) -> UserNotificationSettings:
    result = await db.execute(select(UserNotificationSettings).where(UserNotificationSettings.user_id == user.id))
    settings = result.scalar_one_or_none()
    if settings is None:
        settings = UserNotificationSettings(user_id=user.id)
        db.add(settings)
        await db.commit()
        await db.refresh(settings)
    return settings


# Replace the current user's notification settings wholesale (the settings
# form always submits the full set of toggles together).
async def update_notification_settings(
    db: AsyncSession,
    user: User,
    *,
    email_product_updates: bool,
    email_client_activity: bool,
    email_team_mentions: bool,
    email_weekly_digest: bool,
    email_security_alerts: bool,
    inapp_team: bool,
    inapp_invoicing: bool,
    inapp_projects: bool,
    inapp_messages: bool,
    inapp_meetings: bool,
    inapp_timeline: bool = True,
) -> UserNotificationSettings:
    settings = await get_notification_settings(db, user)
    settings.email_product_updates = email_product_updates
    settings.email_client_activity = email_client_activity
    settings.email_team_mentions = email_team_mentions
    settings.email_weekly_digest = email_weekly_digest
    settings.email_security_alerts = email_security_alerts
    settings.inapp_team = inapp_team
    settings.inapp_invoicing = inapp_invoicing
    settings.inapp_projects = inapp_projects
    settings.inapp_messages = inapp_messages
    settings.inapp_meetings = inapp_meetings
    settings.inapp_timeline = inapp_timeline
    await db.commit()
    await db.refresh(settings)
    return settings


# Get the current user's privacy settings, creating a default row on first
# access — same lazy-creation rationale as get_notification_settings above.
async def get_privacy_settings(db: AsyncSession, user: User) -> UserPrivacySettings:
    result = await db.execute(select(UserPrivacySettings).where(UserPrivacySettings.user_id == user.id))
    settings = result.scalar_one_or_none()
    if settings is None:
        settings = UserPrivacySettings(user_id=user.id)
        db.add(settings)
        await db.commit()
        await db.refresh(settings)
    return settings


# Replace the current user's privacy settings wholesale, same as
# update_notification_settings above.
async def update_privacy_settings(
    db: AsyncSession,
    user: User,
    *,
    profile_visibility: str,
    show_email_to_team: bool,
    show_phone_to_team: bool,
    activity_status_visible: bool,
    analytics_opt_out: bool,
) -> UserPrivacySettings:
    settings = await get_privacy_settings(db, user)
    settings.profile_visibility = profile_visibility
    settings.show_email_to_team = show_email_to_team
    settings.show_phone_to_team = show_phone_to_team
    settings.activity_status_visible = activity_status_visible
    settings.analytics_opt_out = analytics_opt_out
    await db.commit()
    await db.refresh(settings)
    return settings


# ---- Profile: photos + qualifications --------------------------------


# Get the current user's profile row, creating a default one on first access
# — same lazy-creation rationale as get_notification_settings/get_privacy_settings.
async def get_or_create_profile(db: AsyncSession, user: User) -> UserProfile:
    return await get_or_create(db, UserProfile, user_id=user.id)


def profile_skills(profile: UserProfile) -> list[str]:
    return json.loads(profile.skills) if profile.skills else []


def profile_experience(profile: UserProfile) -> list[dict]:
    return json.loads(profile.experience) if profile.experience else []


def profile_education(profile: UserProfile) -> list[dict]:
    return json.loads(profile.education) if profile.education else []


# Full replace of all three together — the qualifications form always submits
# its whole state at once, same "replace wholesale" pattern as
# update_notification_settings. Entries arrive as plain dicts (already
# validated by QualificationsUpdate) and are stored JSON-encoded, same
# convention as Lead.ai_talking_points (see leads/models.py).
async def update_qualifications(
    db: AsyncSession, user: User, *, skills: list[str], experience: list[dict], education: list[dict]
) -> UserProfile:
    profile = await get_or_create_profile(db, user)
    profile.skills = json.dumps(skills)
    profile.experience = json.dumps(experience)
    profile.education = json.dumps(education)
    await db.commit()
    await db.refresh(profile)
    return profile


# Stores an avatar or cover image (core/storage.py) and records its
# path/mime on the profile. Same shape as agencies/service.py's
# save_agency_image. Storage layout: agencies/users/{user_id}/{kind}_{uuid}{ext}
# — nested under the agency upload area, same convention as its `clients/`
# prefix.
async def save_user_image(db: AsyncSession, user: User, *, kind: str, content: bytes, mime_type: str) -> UserProfile:
    validate_image(content, mime_type)
    profile = await get_or_create_profile(db, user)

    path_attr = f"{kind}_storage_path"
    mime_attr = f"{kind}_mime_type"
    old_path: str | None = getattr(profile, path_attr)

    stored_path = await storage.save(
        "agencies",
        f"users/{user.id}/{kind}_{uuid.uuid4().hex}{IMAGE_EXTENSIONS[mime_type]}",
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


async def clear_user_image(db: AsyncSession, user: User, *, kind: str) -> UserProfile:
    profile = await get_or_create_profile(db, user)
    old_path: str | None = getattr(profile, f"{kind}_storage_path")
    setattr(profile, f"{kind}_storage_path", None)
    setattr(profile, f"{kind}_mime_type", None)
    await db.commit()
    await db.refresh(profile)
    if old_path:
        await storage.delete(old_path)
    return profile


def avatar_version(profile: UserProfile) -> str | None:
    return image_version(profile.avatar_storage_path)


def cover_version(profile: UserProfile) -> str | None:
    return image_version(profile.cover_storage_path)


# ---- Appearance --------------------------------------------------------


async def get_or_create_appearance_settings(db: AsyncSession, user: User) -> UserAppearanceSettings:
    return await get_or_create(db, UserAppearanceSettings, user_id=user.id)


async def update_appearance_settings(
    db: AsyncSession, user: User, *, accent_color: str | None
) -> UserAppearanceSettings:
    settings_row = await get_or_create_appearance_settings(db, user)
    settings_row.accent_color = accent_color
    await db.commit()
    await db.refresh(settings_row)
    return settings_row


# Get the current user's tutorial progress, creating a default row (tour not
# completed, nothing dismissed) on first access, same as the settings tables above.
async def get_tutorial_progress(db: AsyncSession, user: User) -> UserTutorialProgress:
    result = await db.execute(select(UserTutorialProgress).where(UserTutorialProgress.user_id == user.id))
    progress = result.scalar_one_or_none()
    if progress is None:
        progress = UserTutorialProgress(user_id=user.id)
        db.add(progress)
        await db.commit()
        await db.refresh(progress)
    return progress


def tutorial_dismissed_popups(progress: UserTutorialProgress) -> list[str]:
    return json.loads(progress.dismissed_popups) if progress.dismissed_popups else []


# Replace the current user's tutorial progress wholesale — the client always
# holds and resends its whole current state, same as update_notification_settings.
async def update_tutorial_progress(
    db: AsyncSession, user: User, *, tour_completed: bool, dismissed_popups: list[str]
) -> UserTutorialProgress:
    progress = await get_tutorial_progress(db, user)
    progress.tour_completed = tour_completed
    progress.dismissed_popups = json.dumps(dismissed_popups)
    await db.commit()
    await db.refresh(progress)
    return progress


# Get the current user's dashboard layout, creating a default row (default
# order, nothing hidden) on first access, same as the settings tables above.
async def get_or_create_dashboard_layout(db: AsyncSession, user: User) -> UserDashboardLayout:
    return await get_or_create(db, UserDashboardLayout, user_id=user.id)


# Any widget id missing from the stored order (new widget shipped after the
# user last customized, or a still-default "[]" row) is appended at the end
# in the canonical order, so the frontend always gets every known widget.
def dashboard_widget_order(layout: UserDashboardLayout) -> list[str]:
    stored = json.loads(layout.widget_order) if layout.widget_order else []
    ordered = [widget_id for widget_id in stored if widget_id in DASHBOARD_WIDGET_IDS]
    ordered += [widget_id for widget_id in DASHBOARD_WIDGET_IDS if widget_id not in ordered]
    return ordered


def dashboard_hidden_widgets(layout: UserDashboardLayout) -> list[str]:
    stored = json.loads(layout.hidden_widgets) if layout.hidden_widgets else []
    return [widget_id for widget_id in stored if widget_id in DASHBOARD_WIDGET_IDS]


# Replace the current user's dashboard layout wholesale — the client always
# holds and resends its whole current state, same as update_tutorial_progress.
async def update_dashboard_layout(
    db: AsyncSession, user: User, *, widget_order: list[str], hidden_widgets: list[str]
) -> UserDashboardLayout:
    layout = await get_or_create_dashboard_layout(db, user)
    layout.widget_order = json.dumps(widget_order)
    layout.hidden_widgets = json.dumps(hidden_widgets)
    await db.commit()
    await db.refresh(layout)
    return layout


# ---- Project dashboard layout ----
# Stored on the same UserDashboardLayout row (project_* columns), read with
# the same "drop unknown ids, append missing ones" rule as the staff dashboard.


def project_dashboard_widget_order(layout: UserDashboardLayout) -> list[str]:
    stored = json.loads(layout.project_widget_order) if layout.project_widget_order else []
    ordered = [widget_id for widget_id in stored if widget_id in PROJECT_DASHBOARD_WIDGET_IDS]
    ordered += [widget_id for widget_id in PROJECT_DASHBOARD_WIDGET_IDS if widget_id not in ordered]
    return ordered


def _project_widget_subset(stored: str | None, default: list[str]) -> list[str]:
    ids = default if stored is None else json.loads(stored)
    return [widget_id for widget_id in ids if widget_id in PROJECT_DASHBOARD_WIDGET_IDS]


def project_dashboard_hidden_widgets(layout: UserDashboardLayout) -> list[str]:
    return _project_widget_subset(layout.project_hidden_widgets, PROJECT_DASHBOARD_DEFAULT_HIDDEN)


def project_dashboard_wide_widgets(layout: UserDashboardLayout) -> list[str]:
    return _project_widget_subset(layout.project_wide_widgets, PROJECT_DASHBOARD_DEFAULT_WIDE)


# Full replace, same as update_dashboard_layout.
async def update_project_dashboard_layout(
    db: AsyncSession, user: User, *, widget_order: list[str], hidden_widgets: list[str], wide_widgets: list[str]
) -> UserDashboardLayout:
    layout = await get_or_create_dashboard_layout(db, user)
    layout.project_widget_order = json.dumps(widget_order)
    layout.project_hidden_widgets = json.dumps(hidden_widgets)
    layout.project_wide_widgets = json.dumps(wide_widgets)
    await db.commit()
    await db.refresh(layout)
    return layout


# Changes the current user's password, requiring the current one as proof of
# ownership (the session's access token alone isn't considered enough for a
# credential change).
async def change_password(db: AsyncSession, user: User, *, current_password: str, new_password: str) -> None:
    if not verify_password(current_password, user.hashed_password):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect password")
    user.hashed_password = hash_password(new_password)
    await db.commit()

    await activity_service.log_account_activity(db, user, event_type="password_changed", summary="Password changed")


# Permanently deletes the current user's account, requiring the current
# password as proof of ownership. Related rows (agency memberships,
# notification/privacy/profile/appearance settings, auth tokens) are removed
# via each table's ON DELETE CASCADE — the only thing the DB can't do is
# clear the user's uploaded images out of storage. Any agency this leaves
# with no owner starts its 30-day deletion hold (agencies/deletion.py).
async def delete_account(db: AsyncSession, user: User, *, current_password: str) -> None:
    if not verify_password(current_password, user.hashed_password):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect password")
    # Imported here because agencies/deletion.py reaches billing and the
    # activity feed, which import this module's models.
    from binx_api.modules.activity.models import CATEGORY_TEAM, VISIBILITY_ADMIN
    from binx_api.modules.agencies import deletion as agency_deletion
    from binx_api.modules.messaging import realtime

    held = await agency_deletion.hold_sole_owned_agencies(db, user)
    user_id, user_name = user.id, user.full_name
    await db.delete(user)
    await db.commit()
    await realtime.manager.close_all(user_id)
    await storage.delete_prefix("agencies", f"users/{user_id}")
    for agency in held:
        await activity_service.log_agency_activity(
            db,
            agency.id,
            category=CATEGORY_TEAM,
            event_type="agency_deletion_scheduled",
            summary=f"{user_name} deleted their account, so {agency.name} is scheduled for deletion",
            visibility=VISIBILITY_ADMIN,
            actor=None,
        )
