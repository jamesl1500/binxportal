"""The e-sign consent wording, shared by every signable document.

Built for the US ESIGN Act / UETA requirements a typed-name signature has to
meet: the signer shows intent (they type their name and press sign), and
agrees to do business electronically. Bump ``CONSENT_VERSION`` whenever the
wording changes; a signature keeps the exact text and version it was given,
so a later wording change never retroactively changes what an old signature
proves. Not legal advice; the wording should be reviewed by counsel.
"""

from __future__ import annotations

CONSENT_VERSION = "2026-11-25"


def build_consent_text(noun: str) -> str:
    """The consent wording, naming the kind of document being signed (e.g.
    ``"proposal"`` or ``"contract"``) so it reads naturally to the signer."""
    return (
        f"I agree to sign this {noun} electronically. Typing my name and selecting "
        "Sign is my signature, and it is as legally binding as a handwritten one. "
        f"I consent to receive this {noun}, the signed record and related notices "
        "electronically, and I confirm I can open and keep a copy of them."
    )


CONSENT_TEXT = build_consent_text("document")
