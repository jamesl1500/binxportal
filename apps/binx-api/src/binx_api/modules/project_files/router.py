"""Adding files to a project in parts: started, sent, then finished
(service.py). Staff and portal have the same four steps, each behind its own
access check. Also the portal's list of what the client has added; staff list
and download files through projects/router.py."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import Response

from binx_api.core import storage
from binx_api.core.dependencies import CurrentUser, DbSession
from binx_api.core.rate_limit import limiter
from binx_api.modules.agencies.dependencies import require_agency_role
from binx_api.modules.agencies.models import ROLE_ADMIN, ROLE_MEMBER, ROLE_OWNER, Agency
from binx_api.modules.billing import service as billing_service
from binx_api.modules.client_portal import service as client_portal_service
from binx_api.modules.client_portal.dependencies import PortalContext, PortalViewer
from binx_api.modules.project_files import service
from binx_api.modules.project_files.schemas import (
    ClientFileRead,
    ClientFilesRead,
    FileUploadCreate,
    FileUploadRead,
)
from binx_api.modules.projects import service as projects_service
from binx_api.modules.projects.models import Project, ProjectFile
from binx_api.modules.projects.router import _file_read as _staff_file_read
from binx_api.modules.projects.schemas import ProjectFileRead
from binx_api.modules.users.models import User

portal_router = APIRouter(prefix="/portal/projects/{project_id}", tags=["client-portal"])
staff_router = APIRouter(prefix="/agencies/{agency_id}/projects/{project_id}", tags=["projects"])

AnyMember = Annotated[tuple[Agency, str], Depends(require_agency_role(ROLE_OWNER, ROLE_ADMIN, ROLE_MEMBER))]


async def _portal_project(db: DbSession, membership: PortalContext, project_id: uuid.UUID) -> Project:
    _agency, client, _contact = membership
    return await client_portal_service.get_portal_project_or_404(db, client.id, project_id)


async def _staff_project(db: DbSession, agency_and_role: AnyMember, project_id: uuid.UUID) -> Project:
    agency, _role = agency_and_role
    return await projects_service.get_project_or_404(db, agency.id, project_id)


PortalProject = Annotated[Project, Depends(_portal_project)]
StaffProject = Annotated[Project, Depends(_staff_project)]


def _file_read(file: ProjectFile, uploaded_by_name: str | None, viewer_id: uuid.UUID | None) -> ClientFileRead:
    return ClientFileRead(
        id=file.id,
        file_name=file.file_name,
        mime_type=file.mime_type,
        size=file.size,
        uploaded_by_name=uploaded_by_name,
        is_mine=viewer_id is not None and file.uploaded_by_id == viewer_id,
        created_at=file.created_at,
    )


async def _save_part(
    db: DbSession, project: Project, actor: User, upload_id: uuid.UUID, number: int, request: Request
) -> None:
    upload = await service.get_upload_or_404(db, project.id, upload_id, actor=actor)
    # As in download_client_file: the bytes can take a while.
    await db.commit()
    content = bytearray()
    async for chunk in request.stream():
        content += chunk
        if len(content) > storage.PART_BYTES:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "That part is too large")
    await service.save_part(upload, number, bytes(content))


# ---- Portal: what the client has added ----


@portal_router.get("/files", response_model=ClientFilesRead)
async def list_client_files(db: DbSession, project: PortalProject, viewer: PortalViewer) -> ClientFilesRead:
    viewer_id = viewer.id if viewer is not None else None
    limits = await billing_service.get_plan_limits(db, project.agency_id)
    return ClientFilesRead(
        files=[_file_read(file, name, viewer_id) for file, name in await service.list_client_files(db, project.id)],
        max_file_bytes=limits.max_file_bytes,
    )


@portal_router.get("/files/{file_id}/download")
async def download_client_file(db: DbSession, project: PortalProject, file_id: uuid.UUID, request: Request) -> Response:
    file = await service.get_client_file_or_404(db, project.id, file_id)
    # Hand the connection back now: a long video would hold it to the end.
    await db.commit()
    return await storage.response(
        file.storage_path, media_type=file.mime_type, filename=file.file_name, byte_range=request.headers.get("range")
    )


@portal_router.delete("/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_client_file(
    db: DbSession, project: PortalProject, current_user: CurrentUser, file_id: uuid.UUID
) -> None:
    file = await service.get_client_file_or_404(db, project.id, file_id)
    await service.delete_client_file(db, file, actor=current_user)


# ---- Portal: uploads ----


@portal_router.post("/uploads", response_model=FileUploadRead, status_code=status.HTTP_201_CREATED)
@limiter.limit("300/minute")
async def start_client_upload(
    request: Request, db: DbSession, project: PortalProject, current_user: CurrentUser, data: FileUploadCreate
) -> FileUploadRead:
    upload = await service.start_upload(db, project, actor=current_user, data=data, from_client=True)
    return FileUploadRead(id=upload.id, part_size=storage.PART_BYTES)


@portal_router.put("/uploads/{upload_id}/parts/{number}", status_code=status.HTTP_204_NO_CONTENT)
async def save_client_part(
    db: DbSession,
    project: PortalProject,
    current_user: CurrentUser,
    upload_id: uuid.UUID,
    number: int,
    request: Request,
) -> None:
    await _save_part(db, project, current_user, upload_id, number, request)


@portal_router.post("/uploads/{upload_id}/finish", response_model=ClientFileRead)
async def finish_client_upload(
    db: DbSession, project: PortalProject, current_user: CurrentUser, upload_id: uuid.UUID
) -> ClientFileRead:
    file = await service.finish_upload(db, project, upload_id, actor=current_user)
    return _file_read(file, current_user.full_name, current_user.id)


@portal_router.delete("/uploads/{upload_id}", status_code=status.HTTP_204_NO_CONTENT)
async def cancel_client_upload(
    db: DbSession, project: PortalProject, current_user: CurrentUser, upload_id: uuid.UUID
) -> None:
    await service.cancel_upload(db, await service.get_upload_or_404(db, project.id, upload_id, actor=current_user))


# ---- Staff: uploads ----


@staff_router.post("/uploads", response_model=FileUploadRead, status_code=status.HTTP_201_CREATED)
@limiter.limit("300/minute")
async def start_upload(
    request: Request, db: DbSession, project: StaffProject, current_user: CurrentUser, data: FileUploadCreate
) -> FileUploadRead:
    upload = await service.start_upload(db, project, actor=current_user, data=data, from_client=False)
    return FileUploadRead(id=upload.id, part_size=storage.PART_BYTES)


@staff_router.put("/uploads/{upload_id}/parts/{number}", status_code=status.HTTP_204_NO_CONTENT)
async def save_part(
    db: DbSession,
    project: StaffProject,
    current_user: CurrentUser,
    upload_id: uuid.UUID,
    number: int,
    request: Request,
) -> None:
    await _save_part(db, project, current_user, upload_id, number, request)


@staff_router.post("/uploads/{upload_id}/finish", response_model=ProjectFileRead)
async def finish_upload(
    db: DbSession, project: StaffProject, current_user: CurrentUser, upload_id: uuid.UUID
) -> ProjectFileRead:
    file = await service.finish_upload(db, project, upload_id, actor=current_user)
    return _staff_file_read(file, current_user.full_name)


@staff_router.delete("/uploads/{upload_id}", status_code=status.HTTP_204_NO_CONTENT)
async def cancel_upload(db: DbSession, project: StaffProject, current_user: CurrentUser, upload_id: uuid.UUID) -> None:
    await service.cancel_upload(db, await service.get_upload_or_404(db, project.id, upload_id, actor=current_user))
