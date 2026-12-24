from functools import lru_cache
from typing import Literal, Self
from urllib.parse import quote_plus

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # An explicit DATABASE_URL always wins (tests, CI, docker-compose set it).
    # Otherwise, when DATABASE_ENDPOINT is set, the URL is assembled from the
    # RDS (Relational Database Service) parts below — see
    # _assemble_database_url. With neither, the local dev default applies.
    database_url: str = "postgresql+asyncpg://binxapi:binxapi@localhost:5432/binxportal"
    database_name: str | None = None
    database_endpoint: str | None = None
    database_username: str | None = None
    database_password: str | None = None
    database_port: int = 5432

    jwt_secret: str = "change-me"
    # Pinned to the HMAC family: tokens are signed and verified with the one
    # shared jwt_secret, so an asymmetric or "none" algorithm is never valid.
    jwt_algorithm: Literal["HS256", "HS384", "HS512"] = "HS256"
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 30
    email_verification_token_expire_hours: int = 24
    password_reset_token_expire_minutes: int = 30
    # A just-used refresh token is still accepted for this many seconds so
    # near-simultaneous requests from one session (multiple tabs, the proxy's
    # parallel data fetches) don't rotate it out from under each other. Replay
    # after this window is still rejected — see auth/service.py's refresh().
    refresh_token_reuse_grace_seconds: int = 30

    # Per-client rate limiting on the auth endpoints (login / signup / password
    # reset / verification resend). Storage is in-process — fine for a single
    # instance; front with Redis (limits[async-redis]) before scaling out. The
    # test suite pins this off; the rate-limit test flips it back on.
    rate_limit_enabled: bool = True
    # When set, the Limiter (core/rate_limit.py) stores counters here instead
    # of in-process memory — e.g. "redis://redis:6379/0" for the Redis
    # container in docker-compose.prod.yml. Unset (the default) keeps the
    # in-process store, which is correct as long as only one API process is
    # running.
    redis_url: str | None = None
    # Shared with binx-web (same env var name there). When set, binx-web's
    # server forwards each visitor's IP with this secret and the rate limiter
    # keys on that IP — see core/rate_limit.py::client_ip. Unset, every call
    # binx-web makes on a visitor's behalf shares one rate-limit bucket.
    proxy_shared_secret: str | None = None
    # Serve the interactive API docs (/docs, /redoc, /openapi.json). Off in
    # production (docker-compose.prod.yml) so the full route map isn't public;
    # binx-web's types come from the committed openapi.json, not the live one.
    api_docs_enabled: bool = True

    # Base URL of the staff portal frontend, used to build links in emails
    frontend_url: str = "http://localhost:3000"

    # S3 bucket every upload goes to (project files, message attachments,
    # agency/client/user images) — set in production and staging (see the
    # compose files). Unset, uploads go to the local *_upload_dir roots below
    # instead. See core/storage.py for the layout and how existing rows keep
    # working across a switch.
    upload_bucket: str | None = None

    # Local-disk root for uploaded project files, when upload_bucket is unset.
    project_upload_dir: str = "uploads/projects"
    # Per-file cap for files sent whole in one request (canvas, tasks, kickoff
    # answers), enforced in projects/service.py. The Files tab sends in parts,
    # up to the plan's max_file_bytes (project_files/service.py).
    project_upload_max_bytes: int = 25 * 1024 * 1024

    # Local-disk root for message attachments, when upload_bucket is unset.
    message_upload_dir: str = "uploads/messages"
    # Per-file cap, enforced in messaging/service.py's save_message_attachment.
    message_upload_max_bytes: int = 25 * 1024 * 1024

    # Per-file cap for documents attached to a proposal (stored in the
    # "agencies" area under {agency_id}/proposals/, so the agency purge
    # removes them). Enforced in proposals/service.py's add_attachment.
    proposal_upload_max_bytes: int = 25 * 1024 * 1024

    # TrueType font for signed-proposal PDFs (proposals/certificate_pdf.py).
    # Unset: DejaVu Sans from the Docker image, else a system Arial, else the
    # built-in Latin-1 font.
    pdf_font_path: str | None = None
    pdf_font_bold_path: str | None = None

    # How long a websocket connection ticket stays valid. The browser can't
    # send the bearer token on a cross-origin WS handshake, so it trades the
    # session for one of these short-lived, single-purpose tokens first (see
    # auth/router.py's /auth/ws-ticket and messaging/realtime.py).
    ws_ticket_expire_seconds: int = 60

    # Local-disk root for an agency's logo / cover image (plus client logos
    # and user avatars/covers under it), when upload_bucket is unset.
    agency_upload_dir: str = "uploads/agencies"
    # Per-image cap, enforced in agencies/service.py's save_agency_image.
    agency_image_max_bytes: int = 5 * 1024 * 1024

    # --- AI (modules/ai/) ---------------------------------------------------
    # The Anthropic SDK's own default env var — anthropic.AsyncAnthropic()
    # would pick this up with zero config, but we read it explicitly so
    # "unset" is a clean, checkable state (see ai/client.py's AiNotConfigured).
    anthropic_api_key: str | None = None
    # The default, capable model — real reasoning tasks (lead-website
    # analysis, the "Ask AI" assistant). ai_fast_model is the cheaper/quicker
    # model for templated drafts; see ai/client.py::complete's `fast` flag.
    ai_model: str = "claude-sonnet-5-5"
    # Haiku 5.5 is ~10x cheaper per token than Haiku 4.5 ($0.10/$0.50 vs
    # $1/$5 per MTok) and supports effort, so drafts run at each feature's
    # own (mostly "low") effort.
    ai_fast_model: str = "claude-haiku-5-5"
    # Seeded onto a new agency's AgencyAiSettings row on first access; each
    # agency's owner/admin can raise these afterward (ai/router.py).
    ai_default_monthly_budget_cents: int = 2000
    ai_default_daily_user_cap: int = 50
    # Global search's query understanding is free for agencies (Binx pays),
    # so this per-member daily ceiling is the only thing bounding its cost.
    # Past it, search keeps working without the interpretation step.
    search_ai_daily_user_cap: int = 300
    # Optional second source for the AI prospector (modules/leads/places.py) —
    # unset means cleanly off, same pattern as anthropic_api_key/
    # stripe_secret_key: find_prospects falls back to web-search-only.
    google_places_api_key: str | None = None

    # --- Stripe (platform billing + Connect) --------------------------------
    # Unset (the default) means Stripe-backed billing/invoicing is cleanly off
    # — mirrors AiNotConfigured's pattern (see billing/service.py,
    # invoicing/service.py). Platform events (subscriptions) and Connect
    # events (connected-account invoicing) arrive on two separate webhook
    # endpoints with two separate signing secrets — see billing/webhooks_router.py
    # and invoicing/webhooks_router.py.
    stripe_secret_key: str | None = None
    stripe_publishable_key: str | None = None
    stripe_webhook_secret: str | None = None
    stripe_connect_webhook_secret: str | None = None
    # v2 Core Accounts (invoicing/service.py's Connect onboarding) reports
    # capability/status changes via a separate "event destination" — a
    # different registration mechanism from the v1 webhook endpoint above,
    # with its own signing secret, delivered to its own route
    # (POST /webhooks/stripe/connect-account). See
    # invoicing/webhooks_router.py.
    stripe_connect_account_webhook_secret: str | None = None
    # Price ids are Stripe-account-specific (test vs live mode mint different
    # ids for "the same" product), so they live in config, not in the plan
    # catalog — see billing/service.py::_price_id_for_plan. Same "unset means
    # cleanly off" pattern as stripe_secret_key above: a required field here
    # would crash Settings() construction (and every test/CI run, and any
    # environment that never plans to sell paid plans) rather than letting
    # _price_id_for_plan's own runtime check fail one specific request with a
    # clean 503 once someone actually tries to change to that plan.
    stripe_price_id_starter: str | None = None
    stripe_price_id_pro: str | None = None
    stripe_price_id_scale: str | None = None
    # A pre-created Stripe Coupon id (percent_off=20, duration=repeating,
    # duration_in_months=3) applied to Checkout for the launch trial-to-paid
    # discount — see billing/service.py::start_checkout. Same "unset means
    # cleanly off" pattern as the price ids above: no coupon configured just
    # means Checkout proceeds at full price.
    stripe_launch_discount_coupon_id: str | None = None

    # --- Email (Amazon SES) --------------------------------------------------
    # Unset (the default — every dev/test environment) means email is cleanly
    # off: core/email.py logs instead of sending, same pattern as
    # anthropic_api_key/stripe_secret_key above. Set in production via a plain
    # (non-secret) env var — see docker-compose.prod.yml.
    ses_from_email: str | None = None
    # Unset by default: SES then leaves Reply-To unset too, which makes mail
    # clients fall back to replying to ses_from_email — a noreply@ address
    # with no inbox behind it, so a reply just disappears. Set this to a
    # monitored inbox (e.g. "support@binxportal.com") once one exists, so a
    # client who hits "reply" on an invite or invoice notice actually reaches
    # someone.
    ses_reply_to: str | None = None
    # Where new product feedback (modules/feedback) is emailed, on top of the
    # in-app alert every platform admin gets. Unset means in-app only.
    feedback_inbox_email: str | None = None
    # Local-dev guard for running with SES_FROM_EMAIL set on a laptop. The
    # account is out of the SES sandbox, so without this every seeded or
    # imported @example.com address would really be mailed — and bounce,
    # against the same domain reputation production sends from. A
    # comma-separated list of full addresses and/or "@domain" entries; mail to
    # anyone else is logged instead of sent (see core/email.py). Unset (the
    # default — production, staging) means no restriction.
    ses_allowed_recipients: str | None = None
    # Dev and E2E only: when SES isn't configured (ses_from_email unset), each
    # email is also written as a JSON file in this folder, so end-to-end tests
    # can read the codes and links that were sent. Ignored when SES is on.
    email_outbox_dir: str | None = None
    # Explicit rather than relying on boto3's IMDS region auto-detection,
    # which isn't guaranteed across botocore versions/configs.
    aws_region: str = "us-east-2"

    # --- Error tracking (Sentry) ---------------------------------------------
    # Unset (every dev/test environment) means Sentry is cleanly off — same
    # pattern as anthropic_api_key/stripe_secret_key above. See main.py's
    # create_app() for the sentry_sdk.init() call this gates.
    sentry_dsn: str | None = None
    sentry_environment: str = "development"
    # Fraction of requests to capture a performance trace for. Kept low —
    # this is error tracking first, not APM — since every sampled trace is
    # billed the same as an error event. Bounded because the Sentry SDK
    # silently drops traces for an out-of-range value rather than erroring.
    sentry_traces_sample_rate: float = Field(default=0.1, ge=0.0, le=1.0)
    # The deployed build (the git SHA in CI — see .github/workflows/deploy.yml),
    # so Sentry can say which release introduced or fixed an issue. Also
    # stamped on every row the admin error log records.
    sentry_release: str | None = None
    # e.g. "https://binx.sentry.io". Only used to deep-link an error in the
    # admin console to the same event in Sentry; unset hides those links.
    sentry_org_url: str | None = None

    # --- Error log (modules/errors) -------------------------------------------
    # Unexpected errors are also kept in Postgres for the Binx admin console
    # (/admin/errors), whether or not Sentry is on. Occurrences older than
    # this are pruned; the grouped issues (and their lifetime counts) stay.
    error_store_enabled: bool = True
    error_retention_days: int = Field(default=30, ge=1, le=365)

    @model_validator(mode="after")
    def _assemble_database_url(self) -> Self:
        if "database_url" in self.model_fields_set or not self.database_endpoint:
            return self
        name, user, password = self.database_name, self.database_username, self.database_password
        if not (name and user and password):
            raise ValueError(
                "DATABASE_ENDPOINT is set, so DATABASE_NAME, DATABASE_USERNAME and DATABASE_PASSWORD are required"
            )
        # RDS-generated passwords can contain URL-reserved characters (@, /, :).
        self.database_url = (
            f"postgresql+asyncpg://{quote_plus(user)}:{quote_plus(password)}"
            f"@{self.database_endpoint}:{self.database_port}/{name}"
        )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
