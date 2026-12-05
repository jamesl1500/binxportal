"""Tidies the "where did they come from" label the browser sends."""

from __future__ import annotations

import re

from binx_api.modules.funnel.models import SOURCE_DIRECT, SOURCE_MAX

_UNSAFE = re.compile(r"[^a-z0-9._-]+")


def normalize_source(raw: str | None) -> str:
    cleaned = _UNSAFE.sub("-", (raw or "").strip().lower()).strip("-")
    return cleaned[:SOURCE_MAX] or SOURCE_DIRECT
