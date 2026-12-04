"""The signing certificate as a PDF: the same record as the certificate page
(the document exactly as sent, each signature with its evidence, the audit
trail), as a file a client can keep and that's emailed to both parties once
a proposal is fully signed.

Text is set in DejaVu Sans when the font is installed (the API's Docker
image installs ``fonts-dejavu-core``), so names and proposal text in any
script render. Without it (some dev machines) a system Arial is tried, and
failing that the PDF falls back to the built-in Helvetica, where characters
outside Latin-1 print as "?". The authoritative record is the stored
snapshot and its hash either way; the PDF is a rendering of it.
"""

from __future__ import annotations

from fpdf.enums import WrapMode, XPos, YPos

from binx_api.modules.esign.pdf_base import EVENT_LABELS as _BASE_EVENT_LABELS
from binx_api.modules.esign.pdf_base import FAINT, INK, OK, RULE, SOFT, WARN, CertificatePDFBase
from binx_api.modules.esign.pdf_base import font_files as _font_files  # noqa: F401 — kept for tests
from binx_api.modules.esign.pdf_base import stamp as _stamp
from binx_api.modules.proposals.schemas import ProposalCertificateRead

_INK = INK
_SOFT = SOFT
_PER_MONTH = " / mo"
_FAINT = FAINT
_RULE = RULE
_OK = OK
_WARN = WARN

_EVENT_LABELS = {
    **_BASE_EVENT_LABELS,
    "client_created": "Became a client",
    "portal_invited": "Invited to the portal",
    "deposit_invoiced": "Deposit invoiced",
    "deposit_paid": "Deposit paid",
    "project_created": "Project started",
    "kickoff_sent": "Kickoff sent",
    "retainer_scheduled": "Monthly billing started",
    "options_chosen": "Options chosen",
    "email_verified": "Email verified",
    "acceptance_blocked": "Setup blocked",
}


def _money(cents: int, currency: str) -> str:
    return f"{cents / 100:,.2f} {currency}"


def _quantity(value: str) -> str:
    number = float(value)
    return str(int(number)) if number.is_integer() else value


class _CertificatePDF(CertificatePDFBase):
    record_kind = "Proposal"

    def __init__(self, certificate: ProposalCertificateRead) -> None:
        super().__init__(
            title=certificate.title,
            agency_name=certificate.agency_name,
            recipient_name=certificate.recipient_name,
            record_id=str(certificate.proposal_id),
            document_hash=certificate.document_hash,
            pdf_title=f"Signing certificate - {certificate.title}",
        )
        self.certificate = certificate

    # -- sections ---------------------------------------------------------------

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
        if c.package_name:
            self.fact("Package chosen", c.package_name)
        if c.content:
            self.ln(1)
            self.para(c.content, size=9.5, gap=3)

        self.lines_table(c)
        self.ln(2)
        self.totals(c)
        self.attachments_block(c.attachments)

    def lines_table(self, c: ProposalCertificateRead) -> None:
        """The lines that were signed for (chosen add-ons marked)."""
        self.use(8.5)
        widths = (95, 15, 32, 32)
        with self.table(
            col_widths=widths,
            text_align=("LEFT", "RIGHT", "RIGHT", "RIGHT"),
            line_height=5,
            borders_layout="HORIZONTAL_LINES",
            first_row_as_headings=True,
            wrapmode=WrapMode.CHAR,
        ) as table:
            table.row(["Description", "Qty", "Unit price", "Amount"])
            for line in c.line_items:
                name = f"{line.description} (add-on)" if line.add_on else line.description
                description = name + (f"\n{line.details}" if line.details else "")
                per = _PER_MONTH if line.billing == "monthly" else ""
                table.row(
                    [
                        self.text_of(description),
                        _quantity(line.quantity),
                        _money(line.unit_price_cents, c.currency) + per,
                        _money(line.amount_cents, c.currency) + per,
                    ]
                )

    def totals(self, c: ProposalCertificateRead) -> None:
        """The one-time totals, then the per-month totals of any monthly
        lines (the one-time block is left out when everything is monthly)."""
        tax_label = f"Tax ({float(c.tax_rate_percent):g}%)"
        if c.subtotal_cents or not c.monthly_total_cents:
            self.totals_row("Subtotal", _money(c.subtotal_cents, c.currency))
            if c.tax_cents:
                self.totals_row(tax_label, _money(c.tax_cents, c.currency))
            self.totals_row("Total", _money(c.total_cents, c.currency), bold=True)
        if c.monthly_total_cents:
            self.ln(1)
            self.totals_row("Monthly", _money(c.monthly_subtotal_cents, c.currency) + _PER_MONTH)
            if c.monthly_tax_cents:
                self.totals_row(tax_label, _money(c.monthly_tax_cents, c.currency) + _PER_MONTH)
            self.totals_row("Monthly total", _money(c.monthly_total_cents, c.currency) + _PER_MONTH, bold=True)

    def totals_row(self, name: str, value: str, *, bold: bool = False) -> None:
        self.use(9.5, bold=bold, color=_INK if bold else _SOFT)
        self.cell(140, 5.5, self.text_of(name), align="R")
        self.cell(0, 5.5, self.text_of(value), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)


def render_certificate_pdf(certificate: ProposalCertificateRead) -> bytes:
    pdf = _CertificatePDF(certificate)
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
    pdf.trail_block(certificate.events, event_labels=_EVENT_LABELS)
    pdf.ln(4)
    pdf.para(
        "This certificate is generated from the record kept when the proposal was sent and signed. "
        "Anyone holding the document can recompute its SHA-256 fingerprint to check it.",
        size=7.5,
        color=_FAINT,
    )
    return bytes(pdf.output())


def certificate_file_name(certificate: ProposalCertificateRead) -> str:
    safe = "".join(ch if ch.isalnum() or ch in " -_" else "" for ch in certificate.title).strip() or "proposal"
    return f"{safe[:80]} - signed.pdf"
