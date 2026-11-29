"""Global search request/response shapes."""

from __future__ import annotations

import uuid
from datetime import date

from pydantic import BaseModel


class SearchHitRead(BaseModel):
    kind: str
    id: uuid.UUID
    title: str
    subtitle: str | None = None
    status: str | None = None
    # Where the result opens in the staff app (a path, e.g. /projects/{id}).
    url: str
    amount_cents: int | None = None
    currency: str | None = None
    # A task's, invoice's or project's due date.
    due_date: date | None = None


class SearchResultsRead(BaseModel):
    query: str
    hits: list[SearchHitRead]
    # Whether the query reads like a question worth GET /search/interpret.
    can_interpret: bool


class InterpretedResultsRead(BaseModel):
    query: str
    # False when there was nothing to filter on or it wasn't available; the
    # caller just keeps showing the instant results.
    interpreted: bool
    # What's being shown, in plain words ("Invoices · overdue · Acme").
    summary: str | None = None
    hits: list[SearchHitRead]
