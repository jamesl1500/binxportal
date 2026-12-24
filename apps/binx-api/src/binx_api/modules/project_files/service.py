"""Adding large files to a project, from the staff Files tab or the portal's,
and the portal's view of them.

Files arrive in parts, each small enough to hold in memory and to send again
on its own when a connection drops. How large a file can be, and how much an
agency can keep, comes from its plan (billing/models.py::PLANS).

What a client adds is an ordinary project file (projects/models.py's
ProjectFile) marked ``from_client``. The client only ever sees the marked
ones: the rest of the staff Files tab is the agency's own.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import PurePath

from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core import storage
from binx_api.core.database import async_session_factory
from binx_api.core.errors import capture_error
from binx_api.modules.activity import service as activity_service
from binx_api.modules.activity.models import CATEGORY_PROJECTS as ACTIVITY_CATEGORY_PROJECTS
from binx_api.modules.agencies.models import ROLE_ADMIN, ROLE_OWNER, AgencyMember
from binx_api.modules.billing import service as billing_service
from binx_api.modules.boards.models import BoardItem, ProjectBoard
from binx_api.modules.kickoffs.models import KickoffAnswer
from binx_api.modules.notifications import service as notifications_service
from binx_api.modules.notifications.models import CATEGORY_PROJECTS, EVENT_CLIENT_FILES_ADDED, Notification
from binx_api.modules.project_files.models import FileUpload
from binx_api.modules.project_files.schemas import FileUploadCreate
from binx_api.modules.projects import service as projects_service
from binx_api.modules.projects.models import Project, ProjectFile, ProjectMember
from binx_api.modules.users.models import User

# Files added within this long of each other are one piece of news.
BATCH_WINDOW = timedelta(minutes=30)

# An upload still unfinished after this long has been abandoned.
ABANDONED_AFTER = timedelta(hours=24)
_CLEANUP_EVERY_SECONDS = 60 * 60
_CLEANUP_FIRST_DELAY_SECONDS = 120
_CLEANUP_BATCH = 100


# ---- The client's files ------------------------------------------------------


async def list_client_files(db: AsyncSession, project_id: uuid.UUID) -> list[tuple[ProjectFile, str | None]]:
    """Everything the client's people have added, newest first, with who."""
    rows = await db.execute(
        select(ProjectFile, User.full_name)
        .outerjoin(User, User.id == ProjectFile.uploaded_by_id)
        .where(ProjectFile.project_id == project_id, ProjectFile.from_client.is_(True))
        .order_by(ProjectFile.created_at.desc(), ProjectFile.file_name)
    )
    return [(file, name) for file, name in rows.all()]


async def get_client_file_or_404(db: AsyncSession, project_id: uuid.UUID, file_id: uuid.UUID) -> ProjectFile:
    file = await projects_service.get_project_file_or_404(db, project_id, file_id)
    if not file.from_client:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    return file


async def delete_client_file(db: AsyncSession, file: ProjectFile, *, actor: User) -> None:
    if file.uploaded_by_id != actor.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the person who added this file can remove it")
    # Canvas cards and kickoff answers show files that are stored here too.
    on_canvas = await db.scalar(
        select(BoardItem.id)
        .join(ProjectBoard, ProjectBoard.id == BoardItem.board_id)
        .where(ProjectBoard.project_id == file.project_id, BoardItem.content.contains(str(file.id)))
        .limit(1)
    )
    if on_canvas is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This file is on the canvas, so it can't be removed here")
    if await db.scalar(select(KickoffAnswer.id).where(KickoffAnswer.file_id == file.id).limit(1)) is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This file is one of your kickoff answers, so it can't be removed here"
        )
    await projects_service.delete_project_file(db, file)


# ---- Uploads -----------------------------------------------------------------


async def start_upload(
    db: AsyncSession, project: Project, *, actor: User, data: FileUploadCreate, from_client: bool
) -> FileUpload:
    await billing_service.assert_file_fits(db, project.agency_id, data.size, from_client=from_client)
    upload_id = uuid.uuid4()
    # The name isn't part of the key: the row has it, and it can be anything.
    key = f"{project.id}/{upload_id.hex}{PurePath(data.file_name).suffix[:16]}"
    storage_path, storage_upload_id = await storage.start_parts("projects", key, content_type=data.mime_type)
    upload = FileUpload(
        id=upload_id,
        project_id=project.id,
        uploaded_by_id=actor.id,
        from_client=from_client,
        file_name=data.file_name,
        mime_type=data.mime_type,
        size=data.size,
        storage_path=storage_path,
        storage_upload_id=storage_upload_id,
    )
    db.add(upload)
    await db.commit()
    return upload


async def get_upload_or_404(
    db: AsyncSession, project_id: uuid.UUID, upload_id: uuid.UUID, *, actor: User, lock: bool = False
) -> FileUpload:
    query = select(FileUpload).where(
        FileUpload.id == upload_id, FileUpload.project_id == project_id, FileUpload.uploaded_by_id == actor.id
    )
    upload = (await db.execute(query.with_for_update() if lock else query)).scalar_one_or_none()
    if upload is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Upload not found")
    return upload


def _part_length(upload: FileUpload, number: int) -> int:
    """How many bytes part ``number`` (from 1) has to be; 0 if there's no such part."""
    start = (number - 1) * storage.PART_BYTES
    return max(0, min(storage.PART_BYTES, upload.size - start)) if number > 0 else 0


async def save_part(upload: FileUpload, number: int, content: bytes) -> None:
    """Sending a part again replaces it."""
    if not content or len(content) != _part_length(upload, number):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That part doesn't fit this upload")
    await storage.save_part(upload.storage_path, upload.storage_upload_id, number, content)


async def finish_upload(db: AsyncSession, project: Project, upload_id: uuid.UUID, *, actor: User) -> ProjectFile:
    done = await db.get(ProjectFile, upload_id)
    if done is None:
        try:
            upload = await get_upload_or_404(db, project.id, upload_id, actor=actor, lock=True)
        except HTTPException:
            # Two finishes at once: the lock made this one wait for the other.
            done = await db.get(ProjectFile, upload_id)
            if done is None:
                raise
    if done is not None:
        if done.project_id != project.id or done.uploaded_by_id != actor.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Upload not found")
        return done

    try:
        # Again, for files that finished since this one started.
        await billing_service.assert_file_fits(db, project.agency_id, upload.size, from_client=upload.from_client)
    except HTTPException:
        await cancel_upload(db, upload)
        raise
    if not await storage.finish_parts(upload.storage_path, upload.storage_upload_id, size=upload.size):
        raise HTTPException(status.HTTP_409_CONFLICT, "Some of the file didn't arrive. Please try again.")
    file = ProjectFile(
        id=upload.id,
        project_id=project.id,
        uploaded_by_id=actor.id,
        from_client=upload.from_client,
        file_name=upload.file_name,
        storage_path=upload.storage_path,
        mime_type=upload.mime_type,
        size=upload.size,
    )
    db.add(file)
    await db.delete(upload)
    await db.commit()
    await db.refresh(file)
    if file.from_client:
        await _tell_staff(db, project, file, actor=actor)
    return file


async def cancel_upload(db: AsyncSession, upload: FileUpload) -> None:
    await storage.abort_parts(upload.storage_path, upload.storage_upload_id)
    await db.delete(upload)
    await db.commit()


# ---- Telling staff -----------------------------------------------------------


async def _staff_ids(db: AsyncSession, project: Project) -> list[uuid.UUID]:
    """The project's team, or the owners and admins if it has none."""
    team = await db.scalars(
        select(ProjectMember.user_id)
        .join(
            AgencyMember,
            (AgencyMember.user_id == ProjectMember.user_id) & (AgencyMember.agency_id == project.agency_id),
        )
        .where(ProjectMember.project_id == project.id)
    )
    ids = list(team.all())
    if ids:
        return ids
    leads = await db.scalars(
        select(AgencyMember.user_id).where(
            AgencyMember.agency_id == project.agency_id, AgencyMember.role.in_([ROLE_OWNER, ROLE_ADMIN])
        )
    )
    return list(leads.all())


async def _tell_staff(db: AsyncSession, project: Project, file: ProjectFile, *, actor: User) -> None:
    """One notification per batch: while someone hasn't read the first, more
    files only update it. Forty photos shouldn't ring forty bells."""
    since = datetime.now(UTC) - BATCH_WINDOW
    recent = await db.scalar(
        select(func.count())
        .select_from(ProjectFile)
        .where(
            ProjectFile.project_id == project.id,
            ProjectFile.uploaded_by_id == actor.id,
            ProjectFile.from_client.is_(True),
            ProjectFile.created_at >= since,
        )
    )
    count = recent or 1
    title = f"{actor.full_name} added files to “{project.name}”"[:255]
    body = file.file_name if count == 1 else f"{count} files, including {file.file_name}"
    link = f"/projects/{project.id}/files"

    updated = await db.scalars(
        update(Notification)
        .where(
            Notification.event_type == EVENT_CLIENT_FILES_ADDED,
            Notification.actor_id == actor.id,
            Notification.link == link,
            Notification.read_at.is_(None),
            Notification.created_at >= since,
        )
        .values(body=body)
        .returning(Notification.user_id)
        .execution_options(synchronize_session=False)
    )
    already_told = set(updated.all())
    await db.commit()

    await notifications_service.notify_many(
        db,
        user_ids=[user_id for user_id in await _staff_ids(db, project) if user_id not in already_told],
        category=CATEGORY_PROJECTS,
        event_type=EVENT_CLIENT_FILES_ADDED,
        title=title,
        body=body,
        link=link,
        agency_id=project.agency_id,
        actor=actor,
    )
    if count == 1:
        await activity_service.log_agency_activity(
            db,
            project.agency_id,
            category=ACTIVITY_CATEGORY_PROJECTS,
            event_type=EVENT_CLIENT_FILES_ADDED,
            summary=title,
            actor=actor,
            target_type="project",
            target_id=project.id,
            target_name=project.name,
        )


# ---- Clean-up ----------------------------------------------------------------


async def drop_abandoned_uploads(db: AsyncSession) -> int:
    """Uploads nobody finished, whose parts would otherwise be stored (and
    paid for) forever."""
    stale = await db.scalars(
        select(FileUpload)
        .where(FileUpload.created_at < datetime.now(UTC) - ABANDONED_AFTER)
        .order_by(FileUpload.created_at)
        .limit(_CLEANUP_BATCH)
        .with_for_update(skip_locked=True)
    )
    uploads = list(stale.all())
    for upload in uploads:
        await storage.abort_parts(upload.storage_path, upload.storage_upload_id)
        await db.delete(upload)
    await db.commit()
    return len(uploads)


async def run_upload_cleanup_loop() -> None:
    """Runs for the life of the API process, started from main.py's lifespan."""
    await asyncio.sleep(_CLEANUP_FIRST_DELAY_SECONDS)
    while True:
        try:
            async with async_session_factory() as db:
                await drop_abandoned_uploads(db)
        except Exception as exc:  # noqa: BLE001 - the loop has to outlive any one failure
            await capture_error(exc, tags={"job": "upload_cleanup"})
        await asyncio.sleep(_CLEANUP_EVERY_SECONDS)
