"""The signing certificate as a PDF — same record as the certificate page,
built on the shared ``esign`` rendering base (see
``binx_api.modules.esign.pdf_base``). Unlike a proposal's certificate there
is no pricing table: the "document" is just the contract's content and its
attachments.
"""

from __future__ import annotations

from binx_api.modules.contracts.schemas import ContractCertificateRead
from binx_api.modules.esign.pdf_base import SOFT, CertificatePDFBase
from binx_api.modules.esign.pdf_base import stamp as _stamp

_SOFT = SOFT


class _ContractCertificatePDF(CertificatePDFBase):
    record_kind = "Contract"

    def __init__(self, certificate: ContractCertificateRead) -> None:
        super().__init__(
            title=certificate.title,
            agency_name=certificate.agency_name,
            recipient_name=certificate.recipient_name,
            record_id=str(certificate.contract_id),
            document_hash=certificate.document_hash,
            pdf_title=f"Signing certificate - {certificate.title}",
        )
        self.certificate = certificate

    def header_block(self) -> None:  # type: ignore[override]
        c = self.certificate
        super().header_block(
            generated_at=c.generated_at,
            document_intact=c.document_intact,
            signature_matches_document=c.signature_matches_document,
            completed_at=c.completed_at,
            requires_countersign=c.requires_countersign,
        )

    def document_block(self) -> None:
        c = self.certificate
        self.heading("Document")
        self.fact("Fingerprint (SHA-256)", c.document_hash)
        if c.recipient_email:
            name = f"{c.recipient_name} · " if c.recipient_name else ""
            self.fact("Sent to", f"{name}{c.recipient_email}")
        self.fact("Sent", _stamp(c.sent_at))
        if c.valid_until:
            self.fact("Valid until", _stamp(c.valid_until))
        if c.content:
            self.ln(1)
            self.para(c.content, size=9.5, gap=3)
        self.attachments_block(c.attachments)


def render_certificate_pdf(certificate: ContractCertificateRead) -> bytes:
    pdf = _ContractCertificatePDF(certificate)
    pdf.alias_nb_pages()
    pdf.add_page()
    pdf.header_block()
    pdf.document_block()
    pdf.signature_block("Client signature", certificate.signature, certificate.signature.signed_via or "")
    if certificate.countersignature is not None:
        pdf.signature_block("Agency countersignature", certificate.countersignature, "agency")
    elif certificate.requires_countersign:
        pdf.heading("Agency countersignature")
        pdf.para("Not yet countersigned.", size=9.5, color=_SOFT)
    pdf.trail_block(certificate.events)
    pdf.ln(4)
    pdf.para(
        "This certificate is generated from the record kept when the contract was sent and signed. "
        "Anyone holding the document can recompute its SHA-256 fingerprint to check it.",
        size=7.5,
        color=_SOFT,
    )
    return bytes(pdf.output())


def certificate_file_name(certificate: ContractCertificateRead) -> str:
    safe = "".join(ch if ch.isalnum() or ch in " -_" else "" for ch in certificate.title).strip() or "contract"
    return f"{safe[:80]} - signed.pdf"
