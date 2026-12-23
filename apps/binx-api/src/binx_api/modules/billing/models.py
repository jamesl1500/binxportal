"""Billing plans — a code-defined subscription catalog, backed by real Stripe
subscriptions.

Every agency has one lazily-created ``AgencySubscription`` row that names its
plan; the plan's limits themselves live in ``PLANS`` here (a plain dict, so a
tier tweak never needs a migration). The limits are enforced at the existing
``_check_can_create_*`` seams in agencies/projects/leads services and at the AI
budget check in ``ai/client.py``. Paid-plan changes go through Stripe Checkout
/ the Billing Portal, kept in sync via webhook — see ``billing/service.py``
and ``billing/webhooks_router.py``.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from binx_api.core.database import Base

# Subscription lifecycle. All four are reachable once Stripe is configured —
# see billing/service.py's webhook-driven mutators.
SUBSCRIPTION_STATUSES: list[str] = ["active", "trialing", "past_due", "canceled"]

# A card-free trial of a paid plan — see billing/service.py::start_trial.
# Converting (via Checkout) during the trial or within the grace window after
# it ends qualifies for the launch discount.
TRIAL_DAYS = 14
TRIAL_DISCOUNT_GRACE_DAYS = 14
TRIAL_DISCOUNT_PERCENT_OFF = 20
TRIAL_DISCOUNT_DURATION_MONTHS = 3

PLAN_FREE = "free"
PLAN_STARTER = "starter"
PLAN_PRO = "pro"
PLAN_SCALE = "scale"

# Cheapest → most expensive. Used for the catalog ordering and "is this an
# upgrade or a downgrade" comparisons on the frontend.
PLAN_ORDER: list[str] = [PLAN_FREE, PLAN_STARTER, PLAN_PRO, PLAN_SCALE]


@dataclass(frozen=True)
class PlanLimits:
    """A plan tier and every cap it carries. ``None`` means unlimited."""

    key: str
    name: str
    price_cents_month: int
    max_owned_agencies: int | None
    max_clients: int | None
    max_active_projects: int | None
    max_leads: int | None
    max_team_members: int | None
    # One file on a project, whoever adds it, and all of an agency's project
    # files together.
    max_file_bytes: int
    max_storage_bytes: int | None
    ai_monthly_budget_cents: int
    ai_daily_user_cap: int


MB = 1024**2
GB = 1024**3

PLANS: dict[str, PlanLimits] = {
    PLAN_FREE: PlanLimits(
        key=PLAN_FREE,
        name="Free",
        price_cents_month=0,
        max_owned_agencies=1,
        max_clients=3,
        max_active_projects=3,
        max_leads=25,
        max_team_members=3,
        max_file_bytes=100 * MB,
        max_storage_bytes=2 * GB,
        ai_monthly_budget_cents=1000,
        ai_daily_user_cap=15,
    ),
    PLAN_STARTER: PlanLimits(
        key=PLAN_STARTER,
        name="Starter",
        price_cents_month=4900,
        max_owned_agencies=2,
        max_clients=15,
        max_active_projects=25,
        max_leads=250,
        max_team_members=10,
        max_file_bytes=GB,
        max_storage_bytes=None,
        ai_monthly_budget_cents=5000,
        ai_daily_user_cap=50,
    ),
    PLAN_PRO: PlanLimits(
        key=PLAN_PRO,
        name="Pro",
        price_cents_month=14900,
        max_owned_agencies=5,
        max_clients=60,
        max_active_projects=150,
        max_leads=2000,
        max_team_members=40,
        max_file_bytes=GB,
        max_storage_bytes=None,
        ai_monthly_budget_cents=20000,
        ai_daily_user_cap=200,
    ),
    PLAN_SCALE: PlanLimits(
        key=PLAN_SCALE,
        name="Scale",
        price_cents_month=39900,
        max_owned_agencies=None,
        max_clients=None,
        max_active_projects=None,
        max_leads=None,
        max_team_members=150,
        max_file_bytes=GB,
        max_storage_bytes=None,
        ai_monthly_budget_cents=75000,
        ai_daily_user_cap=500,
    ),
}

DEFAULT_PLAN = PLAN_FREE


def plan_limits(plan_key: str) -> PlanLimits:
    """The limits for ``plan_key``, falling back to the Free plan for an
    unrecognised value (an old row from a plan that was later removed)."""
    return PLANS.get(plan_key, PLANS[DEFAULT_PLAN])


def plan_at_least(plan_key: str, minimum: str) -> bool:
    """Whether ``plan_key`` sits at or above ``minimum`` in ``PLAN_ORDER`` —
    used to gate plan-tier features (e.g. agency subdomains, starter+). An
    unrecognised plan_key sorts as the lowest tier rather than raising."""
    try:
        index = PLAN_ORDER.index(plan_key)
    except ValueError:
        index = 0
    return index >= PLAN_ORDER.index(minimum)


# One row per agency, created lazily on first access — same pattern as
# ai/models.py's AgencyAiSettings and invoicing's AgencyBillingSettings.
class AgencySubscription(Base):
    __tablename__ = "agency_subscriptions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agency_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agencies.id", ondelete="CASCADE"), unique=True, index=True)

    plan: Mapped[str] = mapped_column(String(20), default=DEFAULT_PLAN)
    status: Mapped[str] = mapped_column(String(20), default="active")
    # When the current paid period ends. Null on the Free plan / before the
    # first successful Checkout.
    current_period_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)

    # Stripe identifiers — set once the agency's first Checkout session
    # completes (see billing/service.py::start_checkout /
    # sync_from_checkout_completed). Null for an agency that has always been
    # on the Free plan.
    stripe_customer_id: Mapped[str | None] = mapped_column(String(255), default=None, unique=True, index=True)
    stripe_subscription_id: Mapped[str | None] = mapped_column(String(255), default=None, unique=True, index=True)
    stripe_price_id: Mapped[str | None] = mapped_column(String(255), default=None)
    # Surfaced by customer.subscription.updated when the owner cancels through
    # the Billing Portal — the subscription stays active until period end.
    cancel_at_period_end: Mapped[bool] = mapped_column(Boolean, default=False)

    # Card-free trial of a paid plan (see service.py::start_trial). trial_plan
    # is the tier being trialed; effective plan limits resolve to it while
    # trial_ends_at is in the future (service.py::get_plan_limits) — no
    # periodic job needed, it's just read-time math. has_used_trial blocks a
    # second trial once one has ever been started.
    trial_plan: Mapped[str | None] = mapped_column(String(20), default=None)
    trial_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    # The deadline for the launch conversion discount — trial_ends_at plus the
    # grace window, set once when the trial starts. Independent of which plan
    # is ultimately purchased.
    trial_discount_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    has_used_trial: Mapped[bool] = mapped_column(Boolean, default=False)
