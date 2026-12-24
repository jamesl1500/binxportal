from datetime import datetime

from pydantic import BaseModel, Field


class PlanLimitsRead(BaseModel):
    key: str
    name: str
    price_cents_month: int
    max_owned_agencies: int | None
    max_clients: int | None
    max_active_projects: int | None
    max_leads: int | None
    max_team_members: int | None
    max_file_bytes: int
    max_storage_bytes: int | None
    ai_monthly_budget_cents: int
    ai_daily_user_cap: int


class PlanUsageRead(BaseModel):
    clients: int
    active_projects: int
    leads: int
    team_members: int
    storage_bytes: int


class SubscriptionRead(BaseModel):
    plan: str
    status: str
    limits: PlanLimitsRead
    usage: PlanUsageRead
    plan_order: list[str]
    # Derived booleans only — raw Stripe ids never reach the frontend.
    has_stripe_customer: bool = False
    has_stripe_subscription: bool = False
    cancel_at_period_end: bool = False
    # When the paid period ends: the next renewal, or the last day of the plan
    # once cancel_at_period_end is set.
    current_period_end: datetime | None = None
    # Card-free trial state (billing/service.py::start_trial). trial_plan /
    # trial_ends_at are set once the trial has ever been started, even after
    # it ends — is_trialing is the one to branch UI on. discount_eligible
    # tells the frontend whether converting right now still gets the launch
    # discount, independent of which plan the trial was for.
    trial_plan: str | None = None
    trial_ends_at: datetime | None = None
    is_trialing: bool = False
    has_used_trial: bool = False
    trial_discount_eligible: bool = False
    trial_discount_expires_at: datetime | None = None
    # Whether a real coupon is actually configured server-side — the
    # frontend must gate any "you'll get 20% off" claim on this, since
    # trial_discount_eligible alone is just a time window and stays true
    # even when no coupon is set (start_checkout then just charges full
    # price; see billing/service.py's module docstring on that pattern).
    launch_discount_configured: bool = False


class ChangePlanRequest(BaseModel):
    plan: str = Field(min_length=1, max_length=20)


class StartTrialRequest(BaseModel):
    plan: str = Field(min_length=1, max_length=20)


class PlanCheckoutRequest(BaseModel):
    plan: str = Field(min_length=1, max_length=20)
    # Where the browser lands after Stripe Checkout completes/cancels —
    # embedded directly into a Stripe-hosted redirect, so restricted to a
    # same-origin relative path (leading "/", no "//" protocol-relative
    # tricks, no scheme) to avoid turning this into an open redirect.
    # Unset keeps the original behavior (lands on Settings > Plan).
    # No lookahead — pydantic's regex engine doesn't support it. Same intent
    # (reject "//host" protocol-relative URLs): the character right after
    # the leading "/" must be a normal path character, never another "/".
    return_to: str | None = Field(default=None, max_length=200, pattern=r"^/([A-Za-z0-9_-][A-Za-z0-9/_-]*)?$")


class BillingPortalRequest(BaseModel):
    target_plan: str | None = Field(default=None, max_length=20)


class CheckoutSessionRead(BaseModel):
    checkout_url: str


class BillingPortalSessionRead(BaseModel):
    portal_url: str
