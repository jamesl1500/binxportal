"""What makes a contract signature binding — the same shape as
proposals/signing.py, built on the shared ``esign`` consent wording and
hashing instead of its own copy. See that module's docstring for the
ESIGN/UETA reasoning; it applies here unchanged.

The document record: when a contract is sent, ``freeze_document`` writes a
canonical JSON snapshot of everything the recipient is agreeing to (title,
content, each attachment's sha256) and its SHA-256. Sent contracts can't be
edited, so the snapshot stays true; the signer's request carries the hash
they were shown and is refused if it doesn't match.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.modules.agencies.models import Agency
from binx_api.modules.contracts.models import (
    EVENT_VIEWED,
    STATUS_DRAFT,
    STATUS_SIGNED,
    Contract,
    ContractAttachment,
    ContractCountersignature,
    ContractEvent,
    ContractSignature,
)
from binx_api.modules.contracts.schemas import (
    ContractCertificateAttachmentRead,
    ContractCertificateRead,
    ContractCertificateSignatureRead,
    ContractEventRead,
)
from binx_api.modules.esign.consent import CONSENT_VERSION, build_consent_text
from binx_api.modules.esign.hashing import canonical_json as _canonical_json
from binx_api.modules.esign.hashing import hash_snapshot

CONSENT_TEXT = build_consent_text("contract")

__all__ = [
    "CONSENT_TEXT",
    "CONSENT_VERSION",
    "hash_snapshot",
    "SNAPSHOT_VERSION",
    "VIEW_DEDUPE_WINDOW",
    "build_snapshot",
    "freeze_document",
    "ensure_document_record",
    "snapshot_is_intact",
    "record_event",
    "record_view",
    "list_events",
    "event_read",
    "build_certificate",
]

SNAPSHOT_VERSION = 1
# Repeat views from the same browser within this window add no new event.
VIEW_DEDUPE_WINDOW = timedelta(minutes=30)


def _iso(value: datetime | None) -> str | None:
    return value.astimezone(UTC).isoformat() if value else None


async def build_snapshot(
    db: AsyncSession,
    contract: Contract,
    *,
    attachments: Sequence[ContractAttachment] | None = None,
) -> str:
    """The canonical JSON of everything a recipient agrees to. Keys are
    sorted, so the same contract always produces the same bytes (and the
    same hash)."""
    agency = await db.get(Agency, contract.agency_id)
    if attachments is None:
        attachments = (
            await db.execute(
                select(ContractAttachment)
                .where(ContractAttachment.contract_id == contract.id)
                .order_by(ContractAttachment.position, ContractAttachment.created_at)
            )
        ).scalars()
    return _canonical_json(
        {
            "version": SNAPSHOT_VERSION,
            "contract_id": str(contract.id),
            "agency": {"id": str(contract.agency_id), "name": agency.name if agency else None},
            "title": contract.title,
            "recipient_name": contract.recipient_name,
            "recipient_email": contract.recipient_email,
            "content": contract.content,
            "valid_until": _iso(contract.valid_until),
            "sent_at": _iso(contract.sent_at),
            "attachments": [
                {"file_name": item.file_name, "size": item.size, "sha256": item.sha256} for item in attachments
            ],
        }
    )


async def freeze_document(
    db: AsyncSession, contract: Contract, *, attachments: Sequence[ContractAttachment] | None = None
) -> None:
    """Records the snapshot and its hash on the contract (the caller commits)."""
    snapshot = await build_snapshot(db, contract, attachments=attachments)
    contract.document_snapshot = snapshot
    contract.document_hash = hash_snapshot(snapshot)


async def ensure_document_record(db: AsyncSession, contract: Contract) -> None:
    """Contracts sent before document records existed get one the first
    time they're opened or signed. Sent contracts can't change, so the
    record made now is the same document the recipient was sent."""
    if contract.status == STATUS_DRAFT or contract.document_hash:
        return
    await freeze_document(db, contract)
    await db.commit()


def snapshot_is_intact(contract: Contract) -> bool:
    """True when the stored snapshot still hashes to the stored fingerprint."""
    if not contract.document_snapshot or not contract.document_hash:
        return False
    return hash_snapshot(contract.document_snapshot) == contract.document_hash


def record_event(
    db: AsyncSession,
    contract_id: uuid.UUID,
    kind: str,
    *,
    actor_user_id: uuid.UUID | None = None,
    actor_label: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    detail: str | None = None,
    occurred_at: datetime | None = None,
) -> ContractEvent:
    """Adds one audit-trail row; the caller commits with the change it records."""
    event = ContractEvent(
        contract_id=contract_id,
        kind=kind,
        occurred_at=occurred_at or datetime.now(UTC),
        actor_user_id=actor_user_id,
        actor_label=(actor_label or None) and actor_label[:255],
        ip_address=(ip_address or None) and ip_address[:64],
        user_agent=(user_agent or None) and user_agent[:512],
        detail=(detail or None) and detail[:1024],
    )
    db.add(event)
    return event


async def record_view(
    db: AsyncSession,
    contract_id: uuid.UUID,
    *,
    actor_user_id: uuid.UUID | None,
    actor_label: str,
    ip_address: str | None,
    user_agent: str | None,
) -> bool:
    """Adds a "viewed" event unless the same browser already viewed within
    the dedupe window. Returns whether one was added; the caller commits."""
    since = datetime.now(UTC) - VIEW_DEDUPE_WINDOW
    recent = await db.scalar(
        select(ContractEvent.id)
        .where(
            ContractEvent.contract_id == contract_id,
            ContractEvent.kind == EVENT_VIEWED,
            ContractEvent.occurred_at >= since,
            ContractEvent.ip_address.is_not_distinct_from(ip_address),
            ContractEvent.user_agent.is_not_distinct_from(user_agent),
        )
        .limit(1)
    )
    if recent is not None:
        return False
    record_event(
        db,
        contract_id,
        EVENT_VIEWED,
        actor_user_id=actor_user_id,
        actor_label=actor_label,
        ip_address=ip_address,
        user_agent=user_agent,
    )
    return True


async def list_events(db: AsyncSession, contract_id: uuid.UUID) -> list[ContractEvent]:
    result = await db.execute(
        select(ContractEvent)
        .where(ContractEvent.contract_id == contract_id)
        .order_by(ContractEvent.occurred_at, ContractEvent.created_at)
    )
    return list(result.scalars().all())


def event_read(event: ContractEvent) -> ContractEventRead:
    return ContractEventRead(
        kind=event.kind,
        occurred_at=event.occurred_at,
        actor_label=event.actor_label,
        ip_address=event.ip_address,
        user_agent=event.user_agent,
        detail=event.detail,
    )


async def build_certificate(db: AsyncSession, contract: Contract) -> ContractCertificateRead:
    """The signed record, from the frozen snapshot rather than today's rows.
    409 until the contract is signed."""
    signature = await db.scalar(select(ContractSignature).where(ContractSignature.contract_id == contract.id))
    if contract.status != STATUS_SIGNED or signature is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This contract hasn't been signed yet")
    await ensure_document_record(db, contract)
    assert contract.document_snapshot is not None and contract.document_hash is not None
    data = json.loads(contract.document_snapshot)
    counter = await db.scalar(
        select(ContractCountersignature).where(ContractCountersignature.contract_id == contract.id)
    )

    return ContractCertificateRead(
        contract_id=contract.id,
        agency_name=data["agency"]["name"] or "",
        title=data["title"],
        recipient_name=data["recipient_name"],
        recipient_email=data["recipient_email"],
        content=data["content"],
        valid_until=datetime.fromisoformat(data["valid_until"]) if data["valid_until"] else None,
        sent_at=datetime.fromisoformat(data["sent_at"]) if data["sent_at"] else None,
        attachments=[ContractCertificateAttachmentRead(**item) for item in data["attachments"]],
        document_hash=contract.document_hash,
        document_intact=snapshot_is_intact(contract),
        signature_matches_document=signature.document_hash == contract.document_hash,
        signature=ContractCertificateSignatureRead(
            signer_name=signature.signer_name,
            signer_email=signature.signer_email,
            signature_text=signature.signature_text,
            signed_at=signature.signed_at,
            ip_address=signature.ip_address,
            user_agent=signature.user_agent,
            signed_via=signature.signed_via,
            consent_version=signature.consent_version,
            consent_text=signature.consent_text,
            document_hash=signature.document_hash,
        ),
        requires_countersign=contract.requires_countersign,
        countersignature=(
            ContractCertificateSignatureRead(
                signer_name=counter.signer_name,
                signer_email=counter.signer_email,
                signature_text=counter.signature_text,
                signed_at=counter.signed_at,
                ip_address=counter.ip_address,
                user_agent=counter.user_agent,
                signed_via="agency",
                consent_version=counter.consent_version,
                consent_text=counter.consent_text,
                document_hash=counter.document_hash,
            )
            if counter
            else None
        ),
        completed_at=contract.completed_at,
        events=[event_read(event) for event in await list_events(db, contract.id)],
        generated_at=datetime.now(UTC),
    )
