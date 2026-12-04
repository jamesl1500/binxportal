"""Contracts: a standalone agreement an agency sends a lead or client to
e-sign, built on the shared ``esign`` engine (see ``binx_api.modules.esign``
and ``signing.py``). Unlike a Proposal there's no pricing, line items or
packages — just a title, a body of prose, and optional attachments; a
contract can also be made from an already-signed proposal's terms
(``source_proposal_id``), carried over by the caller, not derived here.
"""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from binx_api.core.database import Base

STATUS_DRAFT = "draft"
STATUS_SENT = "sent"
STATUS_VIEWED = "viewed"
STATUS_SIGNED = "signed"
STATUS_DECLINED = "declined"

contract_statuses: list[str] = [STATUS_DRAFT, STATUS_SENT, STATUS_VIEWED, STATUS_SIGNED, STATUS_DECLINED]
# Once in one of these, a contract is closed — no more edits, no more status
# transitions except what got it there (same shape as Proposal).
CONTRACT_CLOSED_STATUSES: set[str] = {STATUS_SIGNED, STATUS_DECLINED}

MAX_CONTRACT_ATTACHMENTS = 10

EVENT_SENT = "sent"
EVENT_VIEWED = "viewed"
EVENT_SIGNED = "signed"
EVENT_COUNTERSIGNED = "countersigned"
EVENT_DECLINED = "declined"


# One contract document. Optionally tied to a Lead or an AgencyClient (both
# nullable, same as Proposal — a contract can stand alone), and optionally
# to the Proposal it was generated from. share_token is stored in the clear,
# same reasoning as Proposal.share_token: a copyable, re-shareable link.
class Contract(Base):
    __tablename__ = "contracts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agency_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agencies.id", ondelete="CASCADE"), index=True)
    lead_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("leads.id", ondelete="SET NULL"), default=None, index=True
    )
    client_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("agency_clients.id", ondelete="SET NULL"), default=None, index=True
    )
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)
    # Set when this contract was generated from an accepted proposal's terms
    # ("Convert to contract"); kept even if the proposal is later deleted.
    source_proposal_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("proposals.id", ondelete="SET NULL"), default=None, index=True
    )

    share_token: Mapped[str] = mapped_column(String(64), unique=True, index=True)

    title: Mapped[str] = mapped_column(String(255))
    recipient_name: Mapped[str | None] = mapped_column(String(255), default=None)
    recipient_email: Mapped[str | None] = mapped_column(String(255), default=None)
    status: Mapped[str] = mapped_column(String(20), default=STATUS_DRAFT)
    # The agreement's text — clauses, terms, scope — rendered client-side the
    # same as a proposal's content.
    content: Mapped[str | None] = mapped_column(Text, default=None)

    # Signing after this date is refused (same display-only "expired" state
    # as Proposal.valid_until). Null means it never expires.
    valid_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)

    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    viewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    decline_reason: Mapped[str | None] = mapped_column(String(1024), default=None)

    # The document as sent, frozen, and its SHA-256 — see signing.py. Null on
    # drafts.
    document_snapshot: Mapped[str | None] = mapped_column(Text, default=None)
    document_hash: Mapped[str | None] = mapped_column(String(64), default=None)

    # When on, the agency countersigns after the client does (an owner or
    # admin), and the contract is only complete once both have.
    requires_countersign: Mapped[bool] = mapped_column(Boolean, default=False)
    # Every required signature is in; set once (by sign/countersign).
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)


class ContractAttachment(Base):
    __tablename__ = "contract_attachments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    contract_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contracts.id", ondelete="CASCADE"), index=True)
    uploaded_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)
    position: Mapped[int] = mapped_column(Integer, default=0)

    file_name: Mapped[str] = mapped_column(String(255))
    storage_path: Mapped[str] = mapped_column(String(1024))
    mime_type: Mapped[str] = mapped_column(String(255))
    size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))


# A signed contract's one signature — same shape and reasoning as
# ProposalSignature.
class ContractSignature(Base):
    __tablename__ = "contract_signatures"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    contract_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"), unique=True, index=True
    )
    signer_name: Mapped[str] = mapped_column(String(255))
    signer_email: Mapped[str] = mapped_column(String(255))
    signature_text: Mapped[str] = mapped_column(String(255))
    ip_address: Mapped[str | None] = mapped_column(String(64), default=None)
    signed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    user_agent: Mapped[str | None] = mapped_column(String(512), default=None)
    signed_via: Mapped[str | None] = mapped_column(String(20), default=None)  # link | portal
    consent_version: Mapped[str | None] = mapped_column(String(32), default=None)
    consent_text: Mapped[str | None] = mapped_column(Text, default=None)
    document_hash: Mapped[str | None] = mapped_column(String(64), default=None)


# The agency's signature on a contract that requires one, made by an owner
# or admin after the client has signed — same shape as
# ProposalCountersignature.
class ContractCountersignature(Base):
    __tablename__ = "contract_countersignatures"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    contract_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"), unique=True, index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)
    signer_name: Mapped[str] = mapped_column(String(255))
    signer_email: Mapped[str] = mapped_column(String(255))
    signature_text: Mapped[str] = mapped_column(String(255))
    ip_address: Mapped[str | None] = mapped_column(String(64), default=None)
    user_agent: Mapped[str | None] = mapped_column(String(512), default=None)
    signed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consent_version: Mapped[str] = mapped_column(String(32))
    consent_text: Mapped[str] = mapped_column(Text)
    document_hash: Mapped[str] = mapped_column(String(64))


# The audit trail behind a signature — same shape as ProposalEvent,
# append-only, written by signing.record_event.
class ContractEvent(Base):
    __tablename__ = "contract_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    contract_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contracts.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(30))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)
    actor_label: Mapped[str | None] = mapped_column(String(255), default=None)
    ip_address: Mapped[str | None] = mapped_column(String(64), default=None)
    user_agent: Mapped[str | None] = mapped_column(String(512), default=None)
    detail: Mapped[str | None] = mapped_column(String(1024), default=None)


# Templates: a saved starting point for new contracts (its title, body,
# countersign setting and documents), same shape and reasoning as
# ProposalTemplate — ``data`` is the JSON of schemas.ContractTemplateData.
MAX_CONTRACT_TEMPLATES = 100


class ContractTemplate(Base):
    __tablename__ = "contract_templates"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agency_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agencies.id", ondelete="CASCADE"), index=True)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(String(500), default=None)
    data: Mapped[str] = mapped_column(Text)
    use_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)


# A template's documents, copied onto each contract made from it. Bytes live
# under {agency_id}/contract-templates/{template_id}/ in the "agencies" area.
class ContractTemplateAttachment(Base):
    __tablename__ = "contract_template_attachments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    template_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contract_templates.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    file_name: Mapped[str] = mapped_column(String(255))
    storage_path: Mapped[str] = mapped_column(String(1024))
    mime_type: Mapped[str] = mapped_column(String(255))
    size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
