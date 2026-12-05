"""Canonical JSON + SHA-256 fingerprinting for a frozen document record.

Keys are sorted and separators fixed, so the same document always produces
the same bytes (and the same hash) — the basis a signature's document_hash
is checked against (see each document module's ``freeze_document``).
"""

from __future__ import annotations

import hashlib
import json
from typing import Any


def canonical_json(data: dict[str, Any]) -> str:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def hash_snapshot(snapshot: str) -> str:
    return hashlib.sha256(snapshot.encode("utf-8")).hexdigest()
