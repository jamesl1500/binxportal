"""Anonymous daily counters for the steps of the signup funnel that happen
before there's an account. Everything after signup is read from the real
tables (see service.py), so nothing about a visitor is stored here: just a
day, an event, where they came from, and a count.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import Date, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from binx_api.core.database import Base

EVENT_SIGNUP_VIEWED = "signup_viewed"
EVENT_DEMO_STARTED = "demo_started"
EVENT_DEMO_FINISHED = "demo_finished"
# Used when there's no referrer or campaign tag.
SOURCE_DIRECT = "direct"
SOURCE_MAX = 100


class FunnelDailyCount(Base):
    __tablename__ = "funnel_daily_counts"

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    event: Mapped[str] = mapped_column(String(40), primary_key=True)
    source: Mapped[str] = mapped_column(String(SOURCE_MAX), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0)
