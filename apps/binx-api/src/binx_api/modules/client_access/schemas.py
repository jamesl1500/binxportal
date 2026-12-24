import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

AccessStatus = Literal["requested", "shared", "confirmed", "removing", "removed"]

GrantTo = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]
Account = Annotated[str, StringConstraints(strip_whitespace=True, max_length=255)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]


class AccessPlatformRead(BaseModel):
    key: str
    name: str
    group: str
    grant_label: str
    grant_help: str
    steps: list[str]
    # What this agency entered last time, so it's only typed once.
    last_grant_to: str | None = None


class AccessItemInput(BaseModel):
    platform: str = Field(min_length=1, max_length=40)
    # Only used, and then required, for "Something else".
    name: Name | None = None
    account: Account | None = None
    grant_to: GrantTo
    note: Note | None = None


class AccessRequestCreate(BaseModel):
    items: list[AccessItemInput] = Field(min_length=1, max_length=30)


class AccessItemUpdate(BaseModel):
    account: Account | None = None
    grant_to: GrantTo
    note: Note | None = None


class AccessSendBack(BaseModel):
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class AccessRemovalRequest(BaseModel):
    item_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)


class _AccessItemBase(BaseModel):
    id: uuid.UUID
    platform: str
    name: str
    account: str | None
    grant_label: str
    grant_to: str
    note: str | None
    status: AccessStatus
    sent_back_note: str | None
    shared_at: datetime | None
    confirmed_at: datetime | None
    removed_at: datetime | None
    created_at: datetime


class AccessItemRead(_AccessItemBase):
    last_reminded_at: datetime | None
    shared_by_name: str | None = None
    confirmed_by_name: str | None = None


class PortalAccessItemRead(_AccessItemBase):
    steps: list[str]
    removal_steps: list[str]
    help_url: str | None
