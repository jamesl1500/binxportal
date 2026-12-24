"""Staff endpoints for a client's shared accounts. Any member can use them,
like kickoffs. Each change answers with the client's whole list, so the page
never has to work out what else moved. The client's side is in
client_portal/router.py."""

import uuid
from collections.abc import Sequence
from typing import Annotated

from fastapi import APIRouter, Depends, status

from binx_api.core.dependencies import CurrentUser, DbSession
from binx_api.modules.agencies import service as agencies_service
from binx_api.modules.agencies.dependencies import require_agency_role
from binx_api.modules.agencies.models import ROLE_ADMIN, ROLE_MEMBER, ROLE_OWNER, Agency, AgencyClient
from binx_api.modules.client_access import service
from binx_api.modules.client_access.models import ClientAccessItem
from binx_api.modules.client_access.platforms import PLATFORMS, platform_for
from binx_api.modules.client_access.schemas import (
    AccessItemRead,
    AccessItemUpdate,
    AccessPlatformRead,
    AccessRemovalRequest,
    AccessRequestCreate,
    AccessSendBack,
    PortalAccessItemRead,
)

router = APIRouter(prefix="/agencies/{agency_id}", tags=["client-access"])

AnyMember = Annotated[tuple[Agency, str], Depends(require_agency_role(ROLE_OWNER, ROLE_ADMIN, ROLE_MEMBER))]


async def _agency_client(
    db: DbSession, client_id: uuid.UUID, agency_and_role: AnyMember
) -> tuple[Agency, AgencyClient]:
    agency, _role = agency_and_role
    return agency, await agencies_service.get_client_or_404(db, agency.id, client_id)


ClientInAgency = Annotated[tuple[Agency, AgencyClient], Depends(_agency_client)]


def _shared_fields(item: ClientAccessItem) -> dict:
    return {
        "id": item.id,
        "platform": item.platform,
        "name": item.name,
        "account": item.account,
        "grant_label": platform_for(item.platform).grant_label,
        "grant_to": item.grant_to,
        "note": item.note,
        "status": item.status,
        "sent_back_note": item.sent_back_note,
        "shared_at": item.shared_at,
        "confirmed_at": item.confirmed_at,
        "removed_at": item.removed_at,
        "created_at": item.created_at,
    }


def portal_items_read(items: Sequence[ClientAccessItem]) -> list[PortalAccessItemRead]:
    return [
        PortalAccessItemRead(
            **_shared_fields(item),
            steps=list(platform_for(item.platform).steps),
            removal_steps=list(platform_for(item.platform).removal_steps),
            help_url=platform_for(item.platform).help_url,
        )
        for item in items
    ]


async def _list_read(db: DbSession, client_id: uuid.UUID) -> list[AccessItemRead]:
    items = await service.list_items(db, client_id)
    names = await service.people_names(db, items)
    return [
        AccessItemRead(
            **_shared_fields(item),
            last_reminded_at=item.last_reminded_at,
            shared_by_name=names.get(item.shared_by_id) if item.shared_by_id else None,
            confirmed_by_name=names.get(item.confirmed_by_id) if item.confirmed_by_id else None,
        )
        for item in items
    ]


@router.get("/access-platforms", response_model=list[AccessPlatformRead])
async def list_access_platforms(db: DbSession, agency_and_role: AnyMember) -> list[AccessPlatformRead]:
    agency, _role = agency_and_role
    last = await service.last_grant_details(db, agency.id)
    return [
        AccessPlatformRead(
            key=platform.key,
            name=platform.name,
            group=platform.group,
            grant_label=platform.grant_label,
            grant_help=platform.grant_help,
            steps=list(platform.steps),
            last_grant_to=last.get(platform.key),
        )
        for platform in PLATFORMS.values()
    ]


@router.get("/clients/{client_id}/access", response_model=list[AccessItemRead])
async def list_client_access(db: DbSession, scope: ClientInAgency) -> list[AccessItemRead]:
    _agency, client = scope
    return await _list_read(db, client.id)


@router.post("/clients/{client_id}/access", response_model=list[AccessItemRead], status_code=status.HTTP_201_CREATED)
async def request_client_access(
    db: DbSession, current_user: CurrentUser, scope: ClientInAgency, data: AccessRequestCreate
) -> list[AccessItemRead]:
    agency, client = scope
    await service.request_access(db, agency, client, inputs=data.items, actor=current_user)
    return await _list_read(db, client.id)


@router.post("/clients/{client_id}/access/remind", response_model=list[AccessItemRead])
async def remind_client_access(db: DbSession, scope: ClientInAgency) -> list[AccessItemRead]:
    agency, client = scope
    await service.remind(db, agency, client)
    return await _list_read(db, client.id)


@router.post("/clients/{client_id}/access/request-removal", response_model=list[AccessItemRead])
async def request_client_access_removal(
    db: DbSession, current_user: CurrentUser, scope: ClientInAgency, data: AccessRemovalRequest
) -> list[AccessItemRead]:
    agency, client = scope
    await service.request_removal(db, agency, client, item_ids=data.item_ids, actor=current_user)
    return await _list_read(db, client.id)


@router.patch("/clients/{client_id}/access/{item_id}", response_model=list[AccessItemRead])
async def update_client_access(
    db: DbSession, scope: ClientInAgency, item_id: uuid.UUID, data: AccessItemUpdate
) -> list[AccessItemRead]:
    _agency, client = scope
    item = await service.get_item_or_404(db, client.id, item_id)
    await service.update_item(db, item, account=data.account, grant_to=data.grant_to, note=data.note)
    return await _list_read(db, client.id)


@router.post("/clients/{client_id}/access/{item_id}/confirm", response_model=list[AccessItemRead])
async def confirm_client_access(
    db: DbSession, current_user: CurrentUser, scope: ClientInAgency, item_id: uuid.UUID
) -> list[AccessItemRead]:
    _agency, client = scope
    item = await service.get_item_or_404(db, client.id, item_id)
    await service.confirm_item(db, item, actor=current_user)
    return await _list_read(db, client.id)


@router.post("/clients/{client_id}/access/{item_id}/send-back", response_model=list[AccessItemRead])
async def send_back_client_access(
    db: DbSession, scope: ClientInAgency, item_id: uuid.UUID, data: AccessSendBack
) -> list[AccessItemRead]:
    agency, client = scope
    item = await service.get_item_or_404(db, client.id, item_id)
    await service.send_back(db, agency, item, note=data.note)
    return await _list_read(db, client.id)


@router.post("/clients/{client_id}/access/{item_id}/removed", response_model=list[AccessItemRead])
async def mark_client_access_removed(
    db: DbSession, current_user: CurrentUser, scope: ClientInAgency, item_id: uuid.UUID
) -> list[AccessItemRead]:
    _agency, client = scope
    item = await service.get_item_or_404(db, client.id, item_id)
    await service.mark_removed(db, client, item, actor=current_user)
    return await _list_read(db, client.id)


@router.delete("/clients/{client_id}/access/{item_id}", response_model=list[AccessItemRead])
async def delete_client_access(db: DbSession, scope: ClientInAgency, item_id: uuid.UUID) -> list[AccessItemRead]:
    _agency, client = scope
    item = await service.get_item_or_404(db, client.id, item_id)
    await service.delete_item(db, item)
    return await _list_read(db, client.id)
