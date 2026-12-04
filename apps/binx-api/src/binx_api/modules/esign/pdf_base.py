"""Shared FPDF rendering base for e-sign certificate PDFs.

Font loading, typography and the blocks every signed-document certificate
needs (header/verdict, signature, audit trail, attachments, footer) live
here. A document module (``proposals``, ``contracts``) subclasses
``CertificatePDFBase``, adds whatever "document" section is specific to it
(a priced line-item table for proposals, plain content for contracts), and
builds the page in its own ``render_certificate_pdf``.

Text is set in DejaVu Sans when the font is installed (the API's Docker
image installs ``fonts-dejavu-core``), so names and document text in any
script render. Without it (some dev machines) a system Arial is tried, and
failing that the PDF falls back to the built-in Helvetica, where characters
outside Latin-1 print as "?". The authoritative record is the stored
snapshot and its hash either way; the PDF is a rendering of it.
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol

from fpdf import FPDF
from fpdf.enums import WrapMode, XPos, YPos

from binx_api.core.config import get_settings

settings = get_settings()

# (regular, bold) pairs, first one found wins.
FONT_CANDIDATES: list[tuple[str, str]] = [
    ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
    ("C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/arialbd.ttf"),
    ("/Library/Fonts/Arial Unicode.ttf", "/Library/Fonts/Arial Unicode.ttf"),
]

INK = (10, 10, 11)
SOFT = (110, 110, 118)
FAINT = (161, 161, 170)
RULE = (225, 225, 228)
OK = (22, 101, 52)
WARN = (146, 64, 14)

# The event kinds every signable document shares; a module with more kinds
# of its own (proposals' deposit/kickoff/options events) extends this dict.
EVENT_LABELS: dict[str, str] = {
    "sent": "Sent",
    "viewed": "Viewed",
    "signed": "Signed",
    "countersigned": "Countersigned",
    "declined": "Declined",
}
METHOD_LABELS: dict[str, str] = {
    "portal": "Client portal (signed-in account)",
    "link": "Share link sent to the recipient",
    "agency": "Agency account (countersignature)",
}

# Typographic characters the built-in font can't encode, mapped to ASCII.
ASCII_FALLBACKS = str.maketrans(
    {"“": '"', "”": '"', "‘": "'", "’": "'", "—": "-", "–": "-", "…": "...", "→": "->", "•": "-"}
)


def font_files() -> tuple[str, str] | None:
    configured = settings.pdf_font_path
    candidates = list(FONT_CANDIDATES)
    if configured:
        candidates.insert(0, (configured, settings.pdf_font_bold_path or configured))
    for regular, bold in candidates:
        if Path(regular).is_file() and Path(bold).is_file():
            return regular, bold
    return None


def stamp(value: datetime | None) -> str:
    if value is None:
        return "-"
    return value.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S UTC")


class SignatureLike(Protocol):
    signer_name: str
    signer_email: str
    signature_text: str
    signed_at: datetime
    ip_address: str | None
    user_agent: str | None
    signed_via: str | None
    consent_version: str | None
    consent_text: str | None
    document_hash: str | None


class EventLike(Protocol):
    kind: str
    occurred_at: datetime
    actor_label: str | None
    ip_address: str | None
    user_agent: str | None
    detail: str | None


class AttachmentLike(Protocol):
    file_name: str
    size: int
    sha256: str


class CertificatePDFBase(FPDF):
    """Font setup, typography, and the blocks that look the same whatever
    the document holds. A subclass's ``document_block`` is the only part
    that differs between proposals (priced line items) and contracts
    (plain content)."""

    #: A short label a subclass sets for the footer ("Proposal", "Contract").
    record_kind: str = "Document"

    def __init__(
        self,
        *,
        title: str,
        agency_name: str,
        recipient_name: str | None,
        record_id: str,
        document_hash: str,
        pdf_title: str,
    ) -> None:
        super().__init__(orientation="portrait", unit="mm", format="A4")
        self.cert_title = title
        self.cert_agency_name = agency_name
        self.cert_recipient_name = recipient_name
        self.cert_record_id = record_id
        self.cert_document_hash = document_hash
        self.set_margins(18, 18, 18)
        self.set_auto_page_break(auto=True, margin=20)
        self.set_title(pdf_title)
        self.set_author(agency_name)
        self.set_creator("Binx")
        files = font_files()
        self.has_unicode_font = files is not None
        if files:
            self.add_font("Body", "", files[0])
            self.add_font("Body", "B", files[1])
            self.body_family = "Body"
        else:
            self.body_family = "Helvetica"

    # -- text helpers -----------------------------------------------------------

    def text_of(self, value: str | None) -> str:
        text = value or ""
        if self.has_unicode_font:
            return text
        return text.translate(ASCII_FALLBACKS).encode("latin-1", "replace").decode("latin-1")

    def use(self, size: float, *, bold: bool = False, color: tuple[int, int, int] = INK) -> None:
        self.set_font(self.body_family, "B" if bold else "", size)
        self.set_text_color(*color)

    def para(self, value: str | None, *, size: float = 9.5, bold: bool = False, color=INK, gap: float = 1.5) -> None:
        self.use(size, bold=bold, color=color)
        self.multi_cell(
            0, size * 0.48, self.text_of(value), new_x=XPos.LMARGIN, new_y=YPos.NEXT, wrapmode=WrapMode.CHAR
        )
        self.ln(gap)

    def label(self, value: str) -> None:
        self.use(7, bold=True, color=FAINT)
        self.cell(0, 4, value.upper(), new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    def fact(self, name: str, value: str | None) -> None:
        self.label(name)
        self.para(value if value else "Not recorded", size=9.5, gap=2.5)

    def heading(self, value: str) -> None:
        self.ln(3)
        self.use(13, bold=True)
        self.cell(0, 8, self.text_of(value), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_draw_color(*RULE)
        self.line(self.l_margin, self.get_y(), self.w - self.r_margin, self.get_y())
        self.ln(3)

    def footer(self) -> None:
        self.set_y(-12)
        self.use(7, color=FAINT)
        self.cell(
            0,
            5,
            self.text_of(
                f"{self.record_kind} {self.cert_record_id} · fingerprint {self.cert_document_hash[:16]}…"
            ),
            align="L",
        )
        self.set_x(self.l_margin)
        self.cell(0, 5, f"Page {self.page_no()} of {{nb}}", align="R")

    # -- shared blocks ------------------------------------------------------

    def header_block(
        self,
        *,
        generated_at: datetime,
        document_intact: bool,
        signature_matches_document: bool,
        completed_at: datetime | None,
        requires_countersign: bool,
    ) -> None:
        self.label("Signing certificate")
        self.para(self.cert_title, size=18, bold=True, gap=1)
        recipient = f" to {self.cert_recipient_name}" if self.cert_recipient_name else ""
        self.para(
            f"From {self.cert_agency_name}{recipient}. Generated {stamp(generated_at)}.",
            size=9,
            color=SOFT,
            gap=4,
        )

        verified = document_intact and signature_matches_document
        if not document_intact:
            verdict = "The stored record no longer matches its fingerprint. Treat this certificate with caution."
        elif not signature_matches_document:
            verdict = "This signature predates document fingerprints, so it can't be tied to an exact version."
        else:
            verdict = "Verified: the document below is the exact version that was sent and signed."
        if completed_at is None and requires_countersign:
            verdict += " Awaiting the agency's countersignature."
        self.para(verdict, size=9.5, bold=True, color=OK if verified else WARN, gap=2)

    def attachments_block(self, attachments: list[AttachmentLike]) -> None:
        if not attachments:
            return
        self.ln(2)
        self.label("Attached documents")
        for item in attachments:
            self.para(f"{item.file_name} ({item.size:,} bytes)", size=9, gap=0)
            self.para(f"SHA-256 {item.sha256}", size=7.5, color=SOFT, gap=1.5)

    def signature_block(self, title: str, signature: SignatureLike, method: str) -> None:
        self.heading(title)
        self.para(signature.signature_text, size=20, gap=0)
        self.set_draw_color(*INK)
        self.line(self.l_margin, self.get_y() + 1, self.l_margin + 80, self.get_y() + 1)
        self.ln(4)
        self.fact("Signer", f"{signature.signer_name} · {signature.signer_email}")
        self.fact("Signed", stamp(signature.signed_at))
        self.fact("Method", METHOD_LABELS.get(method, "Not recorded"))
        self.fact("IP address", signature.ip_address)
        self.fact("Browser", signature.user_agent)
        self.fact("Document fingerprint signed", signature.document_hash)
        if signature.consent_text:
            version = f" (version {signature.consent_version})" if signature.consent_version else ""
            self.label(f"Electronic signature consent accepted{version}")
            self.para(signature.consent_text, size=9, color=SOFT, gap=2)

    def trail_block(self, events: list[EventLike], *, event_labels: dict[str, str] | None = None) -> None:
        labels = event_labels or EVENT_LABELS
        self.heading("Audit trail")
        if not events:
            self.para("No events were recorded.", size=9, color=SOFT)
            return
        self.use(8)
        with self.table(
            col_widths=(38, 26, 62, 48),
            line_height=4.5,
            borders_layout="HORIZONTAL_LINES",
            first_row_as_headings=True,
            wrapmode=WrapMode.CHAR,
        ) as table:
            table.row(["Time (UTC)", "Event", "By", "IP address / browser"])
            for event in events:
                what = labels.get(event.kind, event.kind) + (f"\n{event.detail}" if event.detail else "")
                where = "\n".join(part for part in (event.ip_address, event.user_agent) if part) or "-"
                table.row(
                    [
                        stamp(event.occurred_at).removesuffix(" UTC"),
                        self.text_of(what),
                        self.text_of(event.actor_label or "-"),
                        self.text_of(where),
                    ]
                )
