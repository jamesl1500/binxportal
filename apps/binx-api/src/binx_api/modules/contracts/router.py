import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status

from binx_api.core import storage
from binx_api.core.dependencies import CurrentUser, DbSession
from binx_api.core.rate_limit import client_ip, client_user_agent
from binx_api.modules.agencies.dependencies import require_agency_role
from binx_api.modules.agencies.models import ROLE_ADMIN, ROLE_MEMBER, ROLE_OWNER, Agency
from binx_api.modules.contracts import service, signing
from binx_api.modules.contracts.certificate_pdf import certificate_file_name, render_certificate_pdf
from binx_api.modules.contracts.models import Contract, ContractAttachment, ContractSignature
from binx_api.modules.contracts.schemas import (
    ContractAttachmentRead,
    ContractCertificateRead,
    ContractCountersignRequest,
    ContractCreate,
    ContractDeclineRequest,
    ContractDetailRead,
    ContractEventRead,
    ContractPublicRead,
    ContractRead,
    ContractSignatureRead,
    ContractSignRequest,
    ContractUpdate,
    SendContractRequest,
)
from binx_api.modules.esign.consent import CONSENT_TEXT, CONSENT_VERSION

router = APIRouter(prefix="/agencies/{agency_id}/contracts", tags=["contracts"])
public_router = APIRouter(prefix="/contracts/public", tags=["contracts"])

AnyMember = Annotated[tuple[Agency, str], Depends(require_agency_role(ROLE_OWNER, ROLE_ADMIN, ROLE_MEMBER))]
OwnerOrAdmin = Annotated[tuple[Agency, str], Depends(require_agency_role(ROLE_OWNER, ROLE_ADMIN))]


def attachment_read(attachment: ContractAttachment) -> ContractAttachmentRead:
    return ContractAttachmentRead(
        id=attachment.id,
        file_name=attachment.file_name,
        mime_type=attachment.mime_type,
        size=attachment.size,
        sha256=attachment.sha256,
        created_at=attachment.created_at,
    )


async def attachment_download(attachment: ContractAttachment):
    return await storage.response(
        attachment.storage_path, filename=attachment.file_name, media_type=attachment.mime_type
    )


def signature_read(signature: ContractSignature | None) -> ContractSignatureRead | None:
    if signature is None:
        return None
    return ContractSignatureRead(
        signer_name=signature.signer_name,
        signer_email=signature.signer_email,
        signed_at=signature.signed_at,
        signed_via=signature.signed_via,
    )


async def signing_fields(db: DbSession, contract: Contract) -> dict:
    counter = await service.get_countersignature(db, contract.id)
    return {
        "document_hash": contract.document_hash,
        "consent_text": CONSENT_TEXT,
        "consent_version": CONSENT_VERSION,
        "requires_countersign": contract.requires_countersign,
        "countersignature": (
            ContractSignatureRead(
                signer_name=counter.signer_name,
                signer_email=counter.signer_email,
                signed_at=counter.signed_at,
                signed_via="agency",
            )
            if counter
            else None
        ),
        "completed_at": contract.completed_at,
    }


async def certificate_pdf_response(db: DbSession, contract: Contract) -> Response:
    certificate = await signing.build_certificate(db, contract)
    name = certificate_file_name(certificate).replace('"', "")
    return Response(
        content=render_certificate_pdf(certificate),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "private, no-store"},
    )


def link_visitor(request: Request) -> service.Visitor:
    return service.Visitor(
        ip_address=client_ip(request), user_agent=client_user_agent(request), label="Recipient (share link)"
    )


def _read(contract: Contract, lead_name: str | None, client_name: str | None) -> ContractRead:
    return ContractRead(
        id=contract.id,
        agency_id=contract.agency_id,
        lead_id=contract.lead_id,
        client_id=contract.client_id,
        lead_name=lead_name,
        client_name=client_name,
        title=contract.title,
        recipient_name=contract.recipient_name,
        recipient_email=contract.recipient_email,
        status=contract.status,
        display_status=service.display_status(contract),
        source_proposal_id=contract.source_proposal_id,
        valid_until=contract.valid_until,
        sent_at=contract.sent_at,
        created_at=contract.created_at,
    )


async def _detail_read(
    db: DbSession, contract: Contract, lead_name: str | None, client_name: str | None
) -> ContractDetailRead:
    base = _read(contract, lead_name, client_name)
    attachments = await service.list_attachments(db, contract.id)
    signature = await service.get_signature(db, contract.id)
    return ContractDetailRead(
        **base.model_dump(),
        content=contract.content,
        viewed_at=contract.viewed_at,
        decided_at=contract.decided_at,
        decline_reason=contract.decline_reason,
        share_url=service.share_url(contract),
        attachments=[attachment_read(item) for item in attachments],
        signature=signature_read(signature),
        **(await signing_fields(db, contract)),
    )


async def _names(db: DbSession, contract: Contract) -> tuple[str | None, str | None]:
    from binx_api.modules.agencies.models import AgencyClient
    from binx_api.modules.leads.models import Lead

    lead_name = None
    client_name = None
    if contract.lead_id is not None:
        lead = await db.get(Lead, contract.lead_id)
        lead_name = lead.name if lead else None
    if contract.client_id is not None:
        client = await db.get(AgencyClient, contract.client_id)
        client_name = client.name if client else None
    return lead_name, client_name


# ---- Staff CRUD -------------------------------------------------------------


@router.get("", response_model=list[ContractRead])
async def list_contracts(
    db: DbSession,
    agency_and_role: AnyMember,
    lead_id: uuid.UUID | None = None,
    client_id: uuid.UUID | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
) -> list[ContractRead]:
    agency, _role = agency_and_role
    rows = await service.list_contracts(
        db, agency.id, lead_id=lead_id, client_id=client_id, status_filter=status_filter
    )
    return [_read(contract, lead_name, client_name) for contract, lead_name, client_name in rows]


@router.post("", response_model=ContractDetailRead, status_code=status.HTTP_201_CREATED)
async def create_contract(
    db: DbSession, current_user: CurrentUser, agency_and_role: AnyMember, data: ContractCreate
) -> ContractDetailRead:
    agency, _role = agency_and_role
    contract = await service.create_contract(
        db,
        agency,
        created_by=current_user,
        lead_id=data.lead_id,
        client_id=data.client_id,
        title=data.title,
        recipient_name=data.recipient_name,
        recipient_email=data.recipient_email,
        content=data.content,
        valid_until=data.valid_until,
        requires_countersign=data.requires_countersign,
    )
    lead_name, client_name = await _names(db, contract)
    return await _detail_read(db, contract, lead_name, client_name)


@router.get("/{contract_id}", response_model=ContractDetailRead)
async def read_contract(db: DbSession, agency_and_role: AnyMember, contract_id: uuid.UUID) -> ContractDetailRead:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    lead_name, client_name = await _names(db, contract)
    return await _detail_read(db, contract, lead_name, client_name)


@router.patch("/{contract_id}", response_model=ContractDetailRead)
async def update_contract(
    db: DbSession, agency_and_role: AnyMember, contract_id: uuid.UUID, data: ContractUpdate
) -> ContractDetailRead:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    contract = await service.update_contract(
        db,
        contract,
        lead_id=data.lead_id,
        client_id=data.client_id,
        title=data.title,
        recipient_name=data.recipient_name,
        recipient_email=data.recipient_email,
        content=data.content,
        valid_until=data.valid_until,
        requires_countersign=data.requires_countersign,
    )
    lead_name, client_name = await _names(db, contract)
    return await _detail_read(db, contract, lead_name, client_name)


@router.delete("/{contract_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contract(
    db: DbSession, current_user: CurrentUser, agency_and_role: AnyMember, contract_id: uuid.UUID
) -> None:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    await service.delete_contract(db, contract, actor=current_user)


@router.post("/{contract_id}/send", response_model=ContractDetailRead)
async def send_contract(
    db: DbSession,
    current_user: CurrentUser,
    agency_and_role: AnyMember,
    contract_id: uuid.UUID,
    data: SendContractRequest,
) -> ContractDetailRead:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    contract = await service.send_contract(
        db, contract, sent_by=current_user, recipient_email=data.recipient_email
    )
    lead_name, client_name = await _names(db, contract)
    return await _detail_read(db, contract, lead_name, client_name)


@router.get("/{contract_id}/events", response_model=list[ContractEventRead])
async def list_contract_events(
    db: DbSession, agency_and_role: AnyMember, contract_id: uuid.UUID
) -> list[ContractEventRead]:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    return [signing.event_read(event) for event in await signing.list_events(db, contract.id)]


@router.get("/{contract_id}/certificate", response_model=ContractCertificateRead)
async def contract_certificate(
    db: DbSession, agency_and_role: AnyMember, contract_id: uuid.UUID
) -> ContractCertificateRead:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    return await signing.build_certificate(db, contract)


@router.get("/{contract_id}/certificate.pdf")
async def contract_certificate_pdf(db: DbSession, agency_and_role: AnyMember, contract_id: uuid.UUID) -> Response:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    return await certificate_pdf_response(db, contract)


@router.post("/{contract_id}/countersign", response_model=ContractDetailRead)
async def countersign_contract(
    db: DbSession,
    current_user: CurrentUser,
    agency_and_role: OwnerOrAdmin,
    contract_id: uuid.UUID,
    data: ContractCountersignRequest,
    request: Request,
) -> ContractDetailRead:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    contract = await service.countersign_contract(
        db,
        contract,
        user=current_user,
        ip_address=client_ip(request),
        user_agent=client_user_agent(request),
        consent=data.consent,
        document_hash=data.document_hash,
    )
    lead_name, client_name = await _names(db, contract)
    return await _detail_read(db, contract, lead_name, client_name)


# ---- Attachments (staff) ----------------------------------------------------


@router.post("/{contract_id}/attachments", response_model=ContractAttachmentRead, status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    db: DbSession,
    current_user: CurrentUser,
    agency_and_role: AnyMember,
    contract_id: uuid.UUID,
    file: Annotated[UploadFile, File()],
) -> ContractAttachmentRead:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    attachment = await service.add_attachment(
        db,
        contract,
        uploaded_by=current_user,
        file_name=file.filename,
        content=await file.read(),
        mime_type=file.content_type,
    )
    return attachment_read(attachment)


@router.delete("/{contract_id}/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_attachment(
    db: DbSession, agency_and_role: AnyMember, contract_id: uuid.UUID, attachment_id: uuid.UUID
) -> None:
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    attachment = await service.get_attachment_or_404(db, contract.id, attachment_id)
    await service.remove_attachment(db, contract, attachment)


@router.get("/{contract_id}/attachments/{attachment_id}/download")
async def download_attachment(
    db: DbSession, agency_and_role: AnyMember, contract_id: uuid.UUID, attachment_id: uuid.UUID
):
    agency, _role = agency_and_role
    contract = await service.get_contract_or_404(db, agency.id, contract_id)
    attachment = await service.get_attachment_or_404(db, contract.id, attachment_id)
    return await attachment_download(attachment)


# ---- Public (unauthenticated, token-scoped) --------------------------------


async def _public_read(db: DbSession, contract: Contract, agency_name: str) -> ContractPublicRead:
    attachments = await service.list_attachments(db, contract.id)
    signature = await service.get_signature(db, contract.id)
    return ContractPublicRead(
        agency_name=agency_name,
        title=contract.title,
        recipient_name=contract.recipient_name,
        status=contract.status,
        display_status=service.display_status(contract),
        content=contract.content,
        valid_until=contract.valid_until,
        attachments=[attachment_read(item) for item in attachments],
        signature=signature_read(signature),
        **(await signing_fields(db, contract)),
    )


async def _public_after_change(db: DbSession, contract: Contract) -> ContractPublicRead:
    agency = await db.get(Agency, contract.agency_id)
    return await _public_read(db, contract, agency.name if agency else "")


@public_router.get("/{token}", response_model=ContractPublicRead)
async def read_public_contract(db: DbSession, token: str, request: Request) -> ContractPublicRead:
    contract, agency = await service.get_public_contract(db, token, link_visitor(request))
    return await _public_read(db, contract, agency.name)


@public_router.get("/{token}/certificate", response_model=ContractCertificateRead)
async def public_certificate(db: DbSession, token: str) -> ContractCertificateRead:
    contract = await service.get_contract_by_token_or_404(db, token)
    return await signing.build_certificate(db, contract)


@public_router.get("/{token}/certificate.pdf")
async def public_certificate_pdf(db: DbSession, token: str) -> Response:
    contract = await service.get_contract_by_token_or_404(db, token)
    return await certificate_pdf_response(db, contract)


@public_router.get("/{token}/attachments/{attachment_id}")
async def download_public_attachment(db: DbSession, token: str, attachment_id: uuid.UUID):
    contract = await service.get_contract_by_token_or_404(db, token)
    if contract.status == "draft":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment not found")
    attachment = await service.get_attachment_or_404(db, contract.id, attachment_id)
    return await attachment_download(attachment)


@public_router.post("/{token}/sign", response_model=ContractPublicRead)
async def sign_public_contract(
    db: DbSession, token: str, data: ContractSignRequest, request: Request
) -> ContractPublicRead:
    contract = await service.get_contract_by_token_or_404(db, token)
    contract = await service.sign_contract(
        db,
        contract,
        signer_name=data.signer_name,
        signer_email=data.signer_email,
        ip_address=client_ip(request),
        user_agent=client_user_agent(request),
        signed_via=service.SIGNED_VIA_LINK,
        consent=data.consent,
        document_hash=data.document_hash,
    )
    return await _public_after_change(db, contract)


@public_router.post("/{token}/decline", response_model=ContractPublicRead)
async def decline_public_contract(
    db: DbSession, token: str, data: ContractDeclineRequest, request: Request
) -> ContractPublicRead:
    contract = await service.get_contract_by_token_or_404(db, token)
    contract = await service.decline_contract(db, contract, reason=data.reason, visitor=link_visitor(request))
    return await _public_after_change(db, contract)
