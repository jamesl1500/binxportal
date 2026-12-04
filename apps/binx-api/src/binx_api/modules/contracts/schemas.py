import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field

# --- Attachments -------------------------------------------------------------


class ContractAttachmentRead(BaseModel):
    id: uuid.UUID
    file_name: str
    mime_type: str
    size: int
    sha256: str
    created_at: datetime


# --- Create / update ---------------------------------------------------------


class ContractTerms(BaseModel):
    """What a contract says and whether it needs the agency's
    countersignature, without who it's for — shared by contracts and
    templates (ContractTemplateData), so a template holds exactly what a
    contract would carry."""

    title: str = Field(min_length=1, max_length=255)
    content: str | None = Field(default=None, max_length=50_000)
    requires_countersign: bool = False


class ContractCreate(ContractTerms):
    lead_id: uuid.UUID | None = None
    client_id: uuid.UUID | None = None
    recipient_name: str | None = Field(default=None, max_length=255)
    recipient_email: EmailStr | None = None
    valid_until: datetime | None = None
    # Made from this template: its documents are copied onto the contract.
    template_id: uuid.UUID | None = None
    # Made from this proposal's terms ("Convert to contract").
    source_proposal_id: uuid.UUID | None = None


class ContractUpdate(ContractCreate):
    """Full replace of a draft contract — same shape as create."""


# --- Reads --------------------------------------------------------------------


class ContractRead(BaseModel):
    id: uuid.UUID
    agency_id: uuid.UUID
    lead_id: uuid.UUID | None
    client_id: uuid.UUID | None
    lead_name: str | None
    client_name: str | None
    title: str
    recipient_name: str | None
    recipient_email: str | None
    status: str
    # draft | sent | viewed | signed | declined | expired — expired is
    # derived, same idea as proposals' display_status.
    display_status: str
    source_proposal_id: uuid.UUID | None
    valid_until: datetime | None
    sent_at: datetime | None
    created_at: datetime


class ContractSignatureRead(BaseModel):
    signer_name: str
    signer_email: str
    signed_at: datetime
    # link | portal | agency; None on signatures made before it was recorded.
    signed_via: str | None = None


class ContractDetailRead(ContractRead):
    content: str | None
    viewed_at: datetime | None
    decided_at: datetime | None
    decline_reason: str | None
    share_url: str
    attachments: list[ContractAttachmentRead]
    signature: ContractSignatureRead | None
    # The fingerprint of the document as sent (see signing.py), and the
    # e-sign consent the recipient must accept to sign. None on drafts.
    document_hash: str | None
    consent_text: str
    consent_version: str
    requires_countersign: bool
    countersignature: ContractSignatureRead | None
    # Every required signature is in (the agreement is binding).
    completed_at: datetime | None


# --- Public (unauthenticated, token-scoped) view -----------------------------


class ContractPublicRead(BaseModel):
    """What an unauthenticated recipient sees at /contracts/public/{token} —
    deliberately excludes agency_id/lead_id/internal ids."""

    agency_name: str
    title: str
    recipient_name: str | None
    status: str
    display_status: str
    content: str | None
    valid_until: datetime | None
    attachments: list[ContractAttachmentRead]
    signature: ContractSignatureRead | None
    document_hash: str | None
    consent_text: str
    consent_version: str
    requires_countersign: bool
    countersignature: ContractSignatureRead | None
    completed_at: datetime | None


class ContractSignRequest(BaseModel):
    signer_name: str = Field(min_length=1, max_length=255)
    signer_email: EmailStr
    # The signer ticked the e-sign consent, and the fingerprint of the
    # document they were shown. Both are checked by service.sign_contract.
    consent: bool = False
    document_hash: str | None = Field(default=None, max_length=64)


class PortalContractSignRequest(BaseModel):
    """The portal knows who's signing; it still needs consent and the
    fingerprint of what they saw."""

    consent: bool = False
    document_hash: str | None = Field(default=None, max_length=64)


class ContractCountersignRequest(BaseModel):
    """An owner or admin countersigning: their consent and the fingerprint
    of the version they're signing (the one the client signed)."""

    consent: bool = False
    document_hash: str | None = Field(default=None, max_length=64)


class ContractDeclineRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=1024)


class SendContractRequest(BaseModel):
    # Overrides the contract's stored recipient_email for this send only if
    # given — lets staff redirect a send without editing the draft first.
    recipient_email: EmailStr | None = None


# --- Audit trail and signing certificate -------------------------------------


class ContractEventRead(BaseModel):
    kind: str  # sent | viewed | signed | countersigned | declined
    occurred_at: datetime
    actor_label: str | None
    ip_address: str | None
    user_agent: str | None
    detail: str | None


class ContractCertificateAttachmentRead(BaseModel):
    file_name: str
    size: int
    sha256: str


class ContractCertificateSignatureRead(BaseModel):
    signer_name: str
    signer_email: str
    signature_text: str
    signed_at: datetime
    ip_address: str | None
    user_agent: str | None
    signed_via: str | None
    consent_version: str | None
    consent_text: str | None
    # The fingerprint the signer was shown; None for signatures made before
    # fingerprints were recorded.
    document_hash: str | None


class ContractCertificateRead(BaseModel):
    """The record of a signed contract: the document exactly as it was sent
    (read from the frozen snapshot, not today's rows), the signature with
    its evidence, and the audit trail."""

    contract_id: uuid.UUID
    agency_name: str
    title: str
    recipient_name: str | None
    recipient_email: str | None
    content: str | None
    valid_until: datetime | None
    sent_at: datetime | None
    attachments: list[ContractCertificateAttachmentRead]
    document_hash: str
    # The stored snapshot still hashes to document_hash.
    document_intact: bool
    # The signature was made against this exact fingerprint.
    signature_matches_document: bool
    signature: ContractCertificateSignatureRead
    requires_countersign: bool
    countersignature: ContractCertificateSignatureRead | None
    completed_at: datetime | None
    events: list[ContractEventRead]
    generated_at: datetime


# --- Templates ----------------------------------------------------------------


class ContractTemplateData(ContractTerms):
    """A template's contents: a contract's terms, plus how long contracts
    made from it stay open (their valid-until date is set from it)."""

    valid_for_days: int | None = Field(default=None, ge=1, le=365)


class ContractTemplateWrite(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    data: ContractTemplateData


class SaveContractAsTemplateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class ContractTemplateSummaryRead(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    title: str
    requires_countersign: bool
    attachment_count: int
    use_count: int
    last_used_at: datetime | None
    created_at: datetime
    updated_at: datetime | None


class ContractTemplateRead(ContractTemplateSummaryRead):
    data: ContractTemplateData
    attachments: list[ContractAttachmentRead]
