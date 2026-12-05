"""Service layer for contracts — the same "frozen once sent" shape as
proposals/service.py, without the pricing/line-item machinery: a contract is
freely editable as a draft, then only status transitions apply.
"""

from __future__ import annotations

import hashlib
import mimetypes
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core import storage
from binx_api.core.config import get_settings
from binx_api.core.security import generate_opaque_token
from binx_api.modules.activity import service as activity_service
from binx_api.modules.activity.models import CATEGORY_PROPOSALS as ACTIVITY_CATEGORY_CONTRACTS
from binx_api.modules.agencies import service as agencies_service
from binx_api.modules.agencies.models import Agency, AgencyClient
from binx_api.modules.contracts import signing
from binx_api.modules.contracts.models import (
    CONTRACT_CLOSED_STATUSES,
    EVENT_COUNTERSIGNED,
    EVENT_DECLINED,
    EVENT_SENT,
    EVENT_SIGNED,
    MAX_CONTRACT_ATTACHMENTS,
    STATUS_DRAFT,
    STATUS_SENT,
    STATUS_SIGNED,
    STATUS_VIEWED,
    Contract,
    ContractAttachment,
    ContractCountersignature,
    ContractSignature,
)
from binx_api.modules.leads import service as leads_service
from binx_api.modules.leads.models import Lead
from binx_api.modules.notifications import service as notifications_service
from binx_api.modules.notifications.models import CATEGORY_INVOICING as NOTIFY_CATEGORY_CONTRACTS
from binx_api.modules.users.models import User

settings = get_settings()

SIGNED_VIA_LINK = "link"
SIGNED_VIA_PORTAL = "portal"


@dataclass(frozen=True)
class Visitor:
    """Who is acting on a contract and from where, for the audit trail: the
    share-link recipient (no account) or a signed-in portal contact."""

    ip_address: str | None
    user_agent: str | None
    label: str
    user_id: uuid.UUID | None = None


def display_status(contract: Contract, *, now: datetime | None = None) -> str:
    now = now or datetime.now(UTC)
    if contract.status in (STATUS_SENT, STATUS_VIEWED) and contract.valid_until and contract.valid_until < now:
        return "expired"
    if contract.status == STATUS_SIGNED and contract.completed_at is None:
        return "awaiting_countersign"
    return contract.status


def share_url(contract: Contract) -> str:
    return f"{settings.frontend_url}/contracts/public?token={contract.share_token}"


def _require_draft(contract: Contract) -> None:
    if contract.status != STATUS_DRAFT:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a draft contract can be edited")


async def get_contract_or_404(db: AsyncSession, agency_id: uuid.UUID, contract_id: uuid.UUID) -> Contract:
    result = await db.execute(select(Contract).where(Contract.id == contract_id, Contract.agency_id == agency_id))
    contract = result.scalar_one_or_none()
    if contract is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contract not found")
    return contract


async def get_contract_by_token_or_404(db: AsyncSession, raw_token: str) -> Contract:
    result = await db.execute(
        select(Contract)
        .join(Agency, Agency.id == Contract.agency_id)
        .where(Contract.share_token == raw_token, Agency.deletion_scheduled_for.is_(None))
    )
    contract = result.scalar_one_or_none()
    if contract is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contract not found")
    return contract


async def get_signature(db: AsyncSession, contract_id: uuid.UUID) -> ContractSignature | None:
    result = await db.execute(select(ContractSignature).where(ContractSignature.contract_id == contract_id))
    return result.scalar_one_or_none()


async def get_countersignature(db: AsyncSession, contract_id: uuid.UUID) -> ContractCountersignature | None:
    return await db.scalar(select(ContractCountersignature).where(ContractCountersignature.contract_id == contract_id))


# ---- Attachments -----------------------------------------------------------


async def list_attachments(db: AsyncSession, contract_id: uuid.UUID) -> list[ContractAttachment]:
    result = await db.execute(
        select(ContractAttachment)
        .where(ContractAttachment.contract_id == contract_id)
        .order_by(ContractAttachment.position, ContractAttachment.created_at)
    )
    return list(result.scalars().all())


async def get_attachment_or_404(
    db: AsyncSession, contract_id: uuid.UUID, attachment_id: uuid.UUID
) -> ContractAttachment:
    result = await db.execute(
        select(ContractAttachment).where(
            ContractAttachment.id == attachment_id, ContractAttachment.contract_id == contract_id
        )
    )
    attachment = result.scalar_one_or_none()
    if attachment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment not found")
    return attachment


def _clean_file_name(raw: str | None) -> str:
    name = (raw or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    name = "".join(ch for ch in name if ch.isprintable())
    return (name or "attachment")[:255]


def _resolve_mime(name: str, mime_type: str | None) -> str:
    generic = "application/octet-stream"
    sent_type = mime_type if mime_type and mime_type != generic else None
    return sent_type or mimetypes.guess_type(name)[0] or generic


async def add_attachment(
    db: AsyncSession,
    contract: Contract,
    *,
    uploaded_by: User,
    file_name: str | None,
    content: bytes,
    mime_type: str | None,
) -> ContractAttachment:
    _require_draft(contract)
    if not content:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That file is empty")
    if len(content) > settings.proposal_upload_max_bytes:
        max_mb = settings.proposal_upload_max_bytes // (1024 * 1024)
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, f"Files must be {max_mb}MB or smaller")
    count = (await db.execute(select(func.count()).where(ContractAttachment.contract_id == contract.id))).scalar_one()
    if count >= MAX_CONTRACT_ATTACHMENTS:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"A contract can have at most {MAX_CONTRACT_ATTACHMENTS} attachments"
        )

    name = _clean_file_name(file_name)
    resolved_type = _resolve_mime(name, mime_type)
    storage_path = await storage.save(
        "agencies",
        f"{contract.agency_id}/contracts/{contract.id}/{uuid.uuid4().hex}",
        content,
        content_type=resolved_type,
    )
    attachment = ContractAttachment(
        contract_id=contract.id,
        uploaded_by_id=uploaded_by.id,
        position=count,
        file_name=name,
        storage_path=storage_path,
        mime_type=resolved_type,
        size=len(content),
        sha256=hashlib.sha256(content).hexdigest(),
    )
    db.add(attachment)
    await db.commit()
    await db.refresh(attachment)
    return attachment


async def remove_attachment(db: AsyncSession, contract: Contract, attachment: ContractAttachment) -> None:
    _require_draft(contract)
    storage_path = attachment.storage_path
    await db.delete(attachment)
    await db.commit()
    await storage.delete(storage_path)


# ---- Create / update --------------------------------------------------------


async def create_contract(
    db: AsyncSession,
    agency: Agency,
    *,
    created_by: User,
    lead_id: uuid.UUID | None,
    client_id: uuid.UUID | None,
    title: str,
    recipient_name: str | None,
    recipient_email: str | None,
    content: str | None,
    valid_until: datetime | None,
    requires_countersign: bool = False,
    source_proposal_id: uuid.UUID | None = None,
) -> Contract:
    lead: Lead | None = None
    if lead_id is not None:
        lead = await leads_service.get_lead_or_404(db, agency.id, lead_id)
    if client_id is not None:
        await agencies_service.get_client_or_404(db, agency.id, client_id)

    contract = Contract(
        agency_id=agency.id,
        lead_id=lead_id,
        client_id=client_id,
        created_by_id=created_by.id,
        source_proposal_id=source_proposal_id,
        share_token=generate_opaque_token(),
        title=title,
        recipient_name=recipient_name or (lead.contact_name if lead else None),
        recipient_email=recipient_email or (lead.contact_email if lead else None),
        content=content,
        valid_until=valid_until,
        requires_countersign=requires_countersign,
        status=STATUS_DRAFT,
    )
    db.add(contract)
    await db.commit()
    await db.refresh(contract)

    await activity_service.log_agency_activity(
        db,
        agency.id,
        category=ACTIVITY_CATEGORY_CONTRACTS,
        event_type="contract_created",
        summary=f"{created_by.full_name} drafted the contract “{contract.title}”",
        actor=created_by,
        target_type="contract",
        target_id=contract.id,
        target_name=contract.title,
    )
    return contract


async def update_contract(
    db: AsyncSession,
    contract: Contract,
    *,
    lead_id: uuid.UUID | None,
    client_id: uuid.UUID | None,
    title: str,
    recipient_name: str | None,
    recipient_email: str | None,
    content: str | None,
    valid_until: datetime | None,
    requires_countersign: bool = False,
) -> Contract:
    _require_draft(contract)
    if lead_id is not None:
        await leads_service.get_lead_or_404(db, contract.agency_id, lead_id)
    if client_id is not None:
        await agencies_service.get_client_or_404(db, contract.agency_id, client_id)

    contract.lead_id = lead_id
    contract.client_id = client_id
    contract.title = title
    contract.recipient_name = recipient_name
    contract.recipient_email = recipient_email
    contract.content = content
    contract.valid_until = valid_until
    contract.requires_countersign = requires_countersign
    await db.commit()
    await db.refresh(contract)
    return contract


async def list_contracts(
    db: AsyncSession,
    agency_id: uuid.UUID,
    *,
    lead_id: uuid.UUID | None = None,
    client_id: uuid.UUID | None = None,
    status_filter: str | None = None,
) -> list[tuple[Contract, str | None, str | None]]:
    query = (
        select(Contract, Lead.name, AgencyClient.name)
        .outerjoin(Lead, Lead.id == Contract.lead_id)
        .outerjoin(AgencyClient, AgencyClient.id == Contract.client_id)
        .where(Contract.agency_id == agency_id)
    )
    if lead_id is not None:
        query = query.where(Contract.lead_id == lead_id)
    if client_id is not None:
        query = query.where(Contract.client_id == client_id)
    query = query.order_by(Contract.created_at.desc())

    rows = (await db.execute(query)).all()
    if status_filter:
        now = datetime.now(UTC)
        rows = [r for r in rows if display_status(r[0], now=now) == status_filter]
    return [(contract, lead_name, client_name) for contract, lead_name, client_name in rows]


async def delete_contract(db: AsyncSession, contract: Contract, *, actor: User | None = None) -> None:
    if contract.status != STATUS_DRAFT:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a draft contract can be deleted")
    agency_id = contract.agency_id
    title = contract.title
    storage_paths = [attachment.storage_path for attachment in await list_attachments(db, contract.id)]
    await db.delete(contract)
    await db.commit()
    for storage_path in storage_paths:
        await storage.delete(storage_path)

    await activity_service.log_agency_activity(
        db,
        agency_id,
        category=ACTIVITY_CATEGORY_CONTRACTS,
        event_type="contract_deleted",
        summary=(
            f"{actor.full_name} deleted the draft contract “{title}”" if actor else f"Draft contract “{title}” deleted"
        ),
        actor=actor,
        target_type="contract",
        target_name=title,
    )


# ---- Send / view (staff + public) -----------------------------------------


async def send_contract(
    db: AsyncSession, contract: Contract, *, sent_by: User, recipient_email: str | None
) -> Contract:
    if contract.status in CONTRACT_CLOSED_STATUSES:
        raise HTTPException(status.HTTP_409_CONFLICT, "This contract has already been decided")
    if not contract.content or not contract.content.strip():
        raise HTTPException(status.HTTP_409_CONFLICT, "Add content to the contract before sending")
    if recipient_email:
        contract.recipient_email = recipient_email
    if not contract.recipient_email:
        raise HTTPException(status.HTTP_409_CONFLICT, "Add a recipient email before sending")

    contract.status = STATUS_SENT
    contract.sent_at = datetime.now(UTC)
    await signing.freeze_document(db, contract)
    signing.record_event(
        db,
        contract.id,
        EVENT_SENT,
        actor_user_id=sent_by.id,
        actor_label=sent_by.full_name,
        detail=f"Sent to {contract.recipient_email}",
    )
    await db.commit()
    await db.refresh(contract)

    await activity_service.log_agency_activity(
        db,
        contract.agency_id,
        category=ACTIVITY_CATEGORY_CONTRACTS,
        event_type="contract_sent",
        summary=f"{sent_by.full_name} sent the contract “{contract.title}” to {contract.recipient_email}",
        actor=sent_by,
        target_type="contract",
        target_id=contract.id,
        target_name=contract.title,
    )
    return contract


async def record_view(db: AsyncSession, contract: Contract, visitor: Visitor | None = None) -> Contract:
    changed = first_view = False
    if contract.status == STATUS_SENT:
        contract.status = STATUS_VIEWED
        contract.viewed_at = datetime.now(UTC)
        changed = first_view = True
    if visitor is not None:
        changed = (
            await signing.record_view(
                db,
                contract.id,
                actor_user_id=visitor.user_id,
                actor_label=visitor.label,
                ip_address=visitor.ip_address,
                user_agent=visitor.user_agent,
            )
            or changed
        )
    if changed:
        await db.commit()
        if first_view:
            await db.refresh(contract)
    return contract


async def sign_contract(
    db: AsyncSession,
    contract: Contract,
    *,
    signer_name: str,
    signer_email: str,
    ip_address: str | None,
    user_agent: str | None = None,
    signed_via: str = SIGNED_VIA_LINK,
    consent: bool = False,
    document_hash: str | None = None,
    actor_user_id: uuid.UUID | None = None,
) -> Contract:
    await db.refresh(contract, with_for_update=True)
    if contract.status in CONTRACT_CLOSED_STATUSES:
        raise HTTPException(status.HTTP_409_CONFLICT, "This contract has already been decided")
    if display_status(contract) == "expired":
        raise HTTPException(status.HTTP_409_CONFLICT, "This contract has expired — ask the agency to resend it")
    if not consent:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Agree to sign electronically before signing this contract"
        )
    await signing.ensure_document_record(db, contract)
    if not document_hash or document_hash != contract.document_hash:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This isn't the version of the contract you were sent. Reload the page and sign again.",
        )

    now = datetime.now(UTC)
    db.add(
        ContractSignature(
            contract_id=contract.id,
            signer_name=signer_name,
            signer_email=signer_email,
            signature_text=signer_name,
            ip_address=ip_address,
            signed_at=now,
            user_agent=user_agent,
            signed_via=signed_via,
            consent_version=signing.CONSENT_VERSION,
            consent_text=signing.CONSENT_TEXT,
            document_hash=contract.document_hash,
        )
    )
    signing.record_event(
        db,
        contract.id,
        EVENT_SIGNED,
        actor_user_id=actor_user_id,
        actor_label=f"{signer_name} <{signer_email}>",
        ip_address=ip_address,
        user_agent=user_agent,
        detail=f"Signed via {'the client portal' if signed_via == SIGNED_VIA_PORTAL else 'the share link'}",
        occurred_at=now,
    )
    contract.status = STATUS_SIGNED
    contract.decided_at = now
    if not contract.requires_countersign:
        contract.completed_at = now
    await db.commit()
    await db.refresh(contract)

    if contract.created_by_id is not None:
        awaiting = contract.completed_at is None
        await notifications_service.notify(
            db,
            user_id=contract.created_by_id,
            category=NOTIFY_CATEGORY_CONTRACTS,
            event_type="contract_awaiting_countersign" if awaiting else "contract_signed",
            title=(
                f"{signer_name} signed “{contract.title}”. It's ready for your countersignature"
                if awaiting
                else f"{signer_name} signed “{contract.title}”"
            ),
            body=f"Signed by {signer_name} ({signer_email}).",
            link=f"/contracts/{contract.id}",
            agency_id=contract.agency_id,
        )
    await activity_service.log_agency_activity(
        db,
        contract.agency_id,
        category=ACTIVITY_CATEGORY_CONTRACTS,
        event_type="contract_signed",
        summary=f"{signer_name} signed the contract “{contract.title}”",
        target_type="contract",
        target_id=contract.id,
        target_name=contract.title,
    )
    return contract


async def countersign_contract(
    db: AsyncSession,
    contract: Contract,
    *,
    user: User,
    ip_address: str | None,
    user_agent: str | None,
    consent: bool,
    document_hash: str | None,
) -> Contract:
    if not contract.requires_countersign:
        raise HTTPException(status.HTTP_409_CONFLICT, "This contract doesn't need a countersignature")
    if contract.status != STATUS_SIGNED:
        raise HTTPException(status.HTTP_409_CONFLICT, "The client hasn't signed this contract yet")
    if contract.completed_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This contract has already been countersigned")
    if not consent:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Agree to sign electronically before countersigning")
    if not document_hash or document_hash != contract.document_hash:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This isn't the version the client signed. Reload the page and countersign again.",
        )

    now = datetime.now(UTC)
    db.add(
        ContractCountersignature(
            contract_id=contract.id,
            user_id=user.id,
            signer_name=user.full_name,
            signer_email=user.email,
            signature_text=user.full_name,
            ip_address=ip_address,
            user_agent=user_agent,
            signed_at=now,
            consent_version=signing.CONSENT_VERSION,
            consent_text=signing.CONSENT_TEXT,
            document_hash=contract.document_hash,
        )
    )
    signing.record_event(
        db,
        contract.id,
        EVENT_COUNTERSIGNED,
        actor_user_id=user.id,
        actor_label=f"{user.full_name} <{user.email}>",
        ip_address=ip_address,
        user_agent=user_agent,
        detail="Countersigned for the agency",
        occurred_at=now,
    )
    contract.completed_at = now
    await db.commit()
    await db.refresh(contract)

    await activity_service.log_agency_activity(
        db,
        contract.agency_id,
        category=ACTIVITY_CATEGORY_CONTRACTS,
        event_type="contract_countersigned",
        summary=f"{user.full_name} countersigned the contract “{contract.title}”",
        actor=user,
        target_type="contract",
        target_id=contract.id,
        target_name=contract.title,
    )
    return contract


async def decline_contract(
    db: AsyncSession, contract: Contract, *, reason: str | None, visitor: Visitor | None = None
) -> Contract:
    await db.refresh(contract, with_for_update=True)
    if contract.status == STATUS_DRAFT:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contract not found")
    if contract.status in CONTRACT_CLOSED_STATUSES:
        raise HTTPException(status.HTTP_409_CONFLICT, "This contract has already been decided")

    contract.status = "declined"
    contract.decided_at = datetime.now(UTC)
    contract.decline_reason = reason
    signing.record_event(
        db,
        contract.id,
        EVENT_DECLINED,
        actor_user_id=visitor.user_id if visitor else None,
        actor_label=visitor.label if visitor else None,
        ip_address=visitor.ip_address if visitor else None,
        user_agent=visitor.user_agent if visitor else None,
        detail=reason,
        occurred_at=contract.decided_at,
    )
    await db.commit()
    await db.refresh(contract)

    if contract.created_by_id is not None:
        await notifications_service.notify(
            db,
            user_id=contract.created_by_id,
            category=NOTIFY_CATEGORY_CONTRACTS,
            event_type="contract_declined",
            title=f"“{contract.title}” was declined",
            body=reason or "No reason was given.",
            link=f"/contracts/{contract.id}",
            agency_id=contract.agency_id,
        )
    await activity_service.log_agency_activity(
        db,
        contract.agency_id,
        category=ACTIVITY_CATEGORY_CONTRACTS,
        event_type="contract_declined",
        summary=f"The contract “{contract.title}” was declined",
        target_type="contract",
        target_id=contract.id,
        target_name=contract.title,
    )
    return contract


async def get_public_contract(
    db: AsyncSession, raw_token: str, visitor: Visitor | None = None
) -> tuple[Contract, Agency]:
    row = (
        await db.execute(
            select(Contract, Agency)
            .join(Agency, Agency.id == Contract.agency_id)
            .where(Contract.share_token == raw_token, Agency.deletion_scheduled_for.is_(None))
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contract not found")
    contract, agency = row
    if contract.status == STATUS_DRAFT:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contract not found")
    await signing.ensure_document_record(db, contract)
    contract = await record_view(db, contract, visitor)
    return contract, agency


# ---- Convert from an accepted proposal (Phase 3) ---------------------------


async def create_from_proposal(db: AsyncSession, agency: Agency, proposal, *, created_by: User) -> Contract:
    """A new draft contract carrying a signed/accepted proposal's terms
    across: title, scope-of-work content and requires_countersign setting.
    Pricing isn't carried over — a contract has none; the proposal (and its
    invoice/acceptance) stays the record of what was charged."""
    contract = await create_contract(
        db,
        agency,
        created_by=created_by,
        lead_id=proposal.lead_id,
        client_id=proposal.client_id,
        title=proposal.title,
        recipient_name=proposal.recipient_name,
        recipient_email=proposal.recipient_email,
        content=proposal.content,
        valid_until=None,
        requires_countersign=proposal.requires_countersign,
        source_proposal_id=proposal.id,
    )
    return contract
