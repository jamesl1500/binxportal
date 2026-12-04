"""Shared e-sign engine: the pieces of proposals' signing machinery that
don't depend on pricing or line items, so a second document type (contracts)
can be legally binding the same way without a second implementation.

``consent`` holds the ESIGN/UETA consent wording and its version;
``hashing`` the canonical-JSON + SHA-256 fingerprinting a document record is
built from; ``pdf_base`` the FPDF rendering helpers (fonts, typography,
signature and audit-trail blocks) a certificate PDF is built from. Each
document module (``proposals``, ``contracts``) keeps its own tables and its
own ``signing.py``/``certificate_pdf.py`` built on top of these.
"""
