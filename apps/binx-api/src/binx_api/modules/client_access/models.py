"""The accounts a client shares with the agency: what was asked for, whether
it works, and whether it has been taken back.

Binx never stores a password or a login here. The client adds the agency on
the platform itself (see platforms.py), and this only keeps track of it.
"""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from binx_api.core.database import Base

# requested -> shared (the client says it's done) -> confirmed (staff got in)
# -> removing (staff asked for it to be taken back) -> removed.
ACCESS_REQUESTED = "requested"
ACCESS_SHARED = "shared"
ACCESS_CONFIRMED = "confirmed"
ACCESS_REMOVING = "removing"
ACCESS_REMOVED = "removed"

# The agency can (as far as anyone knows) still get into these.
LIVE_ACCESS: tuple[str, ...] = (ACCESS_SHARED, ACCESS_CONFIRMED, ACCESS_REMOVING)
# The client has something to do.
WAITING_ON_CLIENT: tuple[str, ...] = (ACCESS_REQUESTED, ACCESS_REMOVING)


class ClientAccessItem(Base):
    __tablename__ = "client_access_items"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agency_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agencies.id", ondelete="CASCADE"), index=True)
    client_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agency_clients.id", ondelete="CASCADE"), index=True)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)

    # A platforms.py key. ``name`` is what it's called on screen: the
    # platform's name, or what staff typed for "Something else".
    platform: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    # Which of the client's accounts, e.g. "@northwind" (optional).
    account: Mapped[str | None] = mapped_column(String(255), default=None)
    # The agency's own detail for the client to enter: an email or partner ID.
    grant_to: Mapped[str] = mapped_column(String(255))
    note: Mapped[str | None] = mapped_column(String(1000), default=None)

    status: Mapped[str] = mapped_column(String(20), default=ACCESS_REQUESTED)
    # Why staff sent it back ("we can see the Page but not the ad account").
    sent_back_note: Mapped[str | None] = mapped_column(String(1000), default=None)

    last_reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    shared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    shared_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    confirmed_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)
    removed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
