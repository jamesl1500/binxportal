import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from binx_api.core.config import get_settings
from binx_api.core.error_handling import app_error_handler, init_sentry, install_error_handling
from binx_api.core.errors import TooManyRequests
from binx_api.core.rate_limit import limiter
from binx_api.modules.activity.router import router as activity_router
from binx_api.modules.admin.router import router as admin_router
from binx_api.modules.agencies.deletion import run_purge_loop
from binx_api.modules.agencies.router import router as agencies_router
from binx_api.modules.ai.router import router as ai_router
from binx_api.modules.auth.router import router as auth_router
from binx_api.modules.billing.router import router as billing_router
from binx_api.modules.billing.webhooks_router import router as billing_webhooks_router
from binx_api.modules.boards.router import public_router as boards_public_router
from binx_api.modules.boards.router import router as boards_router
from binx_api.modules.client_access.router import router as client_access_router
from binx_api.modules.client_portal.router import router as client_portal_router
from binx_api.modules.contracts.router import public_router as contracts_public_router
from binx_api.modules.contracts.router import router as contracts_router
from binx_api.modules.dashboard.router import router as dashboard_router
from binx_api.modules.errors.router import admin_router as errors_admin_router
from binx_api.modules.errors.router import router as errors_router
from binx_api.modules.exports.router import router as exports_router
from binx_api.modules.feedback.router import admin_router as feedback_admin_router
from binx_api.modules.feedback.router import router as feedback_router
from binx_api.modules.files.router import router as files_router
from binx_api.modules.funnel.router import admin_router as funnel_admin_router
from binx_api.modules.funnel.router import router as funnel_router
from binx_api.modules.imports.router import router as imports_router
from binx_api.modules.invoicing.recurring_router import router as recurring_invoices_router
from binx_api.modules.invoicing.recurring_service import run_recurring_loop
from binx_api.modules.invoicing.router import router as invoicing_router
from binx_api.modules.invoicing.webhooks_router import router as invoicing_webhooks_router
from binx_api.modules.kickoffs.router import router as kickoffs_router
from binx_api.modules.kickoffs.router import templates_router as kickoff_templates_router
from binx_api.modules.lead_portal.router import public_router as lead_portal_public_router
from binx_api.modules.lead_portal.router import router as lead_portal_router
from binx_api.modules.leads.router import router as leads_router
from binx_api.modules.meetings.router import router as meetings_router
from binx_api.modules.messaging.router import router as conversations_router
from binx_api.modules.messaging.router import ws_router as messaging_ws_router
from binx_api.modules.notifications.router import router as notifications_router
from binx_api.modules.ops.router import router as ops_router
from binx_api.modules.project_files.router import portal_router as portal_files_router
from binx_api.modules.project_files.router import staff_router as project_uploads_router
from binx_api.modules.project_files.service import run_upload_cleanup_loop
from binx_api.modules.projects.router import router as projects_router
from binx_api.modules.proposals.completion import run_completion_loop
from binx_api.modules.proposals.router import public_router as proposals_public_router
from binx_api.modules.proposals.router import router as proposals_router
from binx_api.modules.proposals.templates_router import router as proposal_templates_router
from binx_api.modules.search.router import router as search_router
from binx_api.modules.services.router import categories_router as service_categories_router
from binx_api.modules.services.router import router as services_router
from binx_api.modules.time_tracking.router import router as time_tracking_router
from binx_api.modules.timeline.router import router as timeline_router
from binx_api.modules.users.router import router as users_router

# Ensures binx_api.* loggers (e.g. the console-log email backend) are actually emitted.
logging.basicConfig(level=logging.INFO)


async def _on_rate_limited(request: Request, exc: Exception) -> Response:
    """A 429 in the same shape as every other error (``detail`` + ``code``),
    so binx-web shows "Too many requests…" instead of its generic fallback:
    slowapi's own body is ``{"error": "Rate limit exceeded: …"}``, which no
    caller reads. slowapi's handler still runs for its rate-limit headers
    (``Retry-After`` and friends, when enabled). Typed the way Starlette's
    handler registry expects (any ``Exception``); only ever registered for
    ``RateLimitExceeded``, anything else is re-raised untouched."""
    if not isinstance(exc, RateLimitExceeded):
        raise exc
    slowapi_response = _rate_limit_exceeded_handler(request, exc)
    response = await app_error_handler(request, TooManyRequests())
    for name, value in slowapi_response.headers.items():
        if name.lower() == "retry-after" or name.lower().startswith("x-ratelimit"):
            response.headers[name] = value
    return response


@asynccontextmanager
async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Runs the background jobs, which have to happen even if nobody
    visits: erasing agencies whose 30-day deletion hold has ended (the
    Privacy Policy promises the data is gone on schedule), billing
    recurring invoices on their date, finishing signed proposals whose
    follow-up a crash or restart interrupted (proposals/completion.py), and
    dropping uploads nobody finished (project_files/service.py)."""
    jobs = [
        asyncio.create_task(run_purge_loop()),
        asyncio.create_task(run_recurring_loop()),
        asyncio.create_task(run_completion_loop()),
        asyncio.create_task(run_upload_cleanup_loop()),
    ]
    try:
        yield
    finally:
        for job in jobs:
            job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)


def create_app() -> FastAPI:
    settings = get_settings()

    # Cleanly off when SENTRY_DSN is unset (dev, CI, test). See
    # core/error_handling.py for what's configured and why.
    init_sentry(settings)

    docs = settings.api_docs_enabled
    app = FastAPI(
        title="Binx API",
        lifespan=_lifespan,
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
    )

    # Rate limiting — the @limiter.limit decorators in modules/auth/router.py
    # need the limiter on app.state, and a handler to turn a breach into 429.
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, _on_rate_limited)

    # One error shape for every response, a request id on every request, and
    # each unexpected error reported once to Sentry and the admin error log
    # (/admin/errors). See core/errors.py.
    install_error_handling(app)

    # API Ops
    app.include_router(ops_router)

    # Files
    app.include_router(files_router)

    app.include_router(auth_router)
    app.include_router(users_router)
    app.include_router(agencies_router)
    app.include_router(projects_router)
    app.include_router(conversations_router)
    app.include_router(messaging_ws_router)
    app.include_router(invoicing_router)
    app.include_router(meetings_router)
    app.include_router(notifications_router)
    app.include_router(activity_router)
    app.include_router(client_portal_router)
    app.include_router(dashboard_router)
    app.include_router(leads_router)
    app.include_router(lead_portal_router)
    app.include_router(lead_portal_public_router)
    app.include_router(ai_router)
    app.include_router(billing_router)
    app.include_router(billing_webhooks_router)
    app.include_router(invoicing_webhooks_router)
    app.include_router(boards_router)
    app.include_router(boards_public_router)
    app.include_router(proposals_router)
    app.include_router(proposal_templates_router)
    app.include_router(proposals_public_router)
    app.include_router(contracts_router)
    app.include_router(contracts_public_router)
    app.include_router(services_router)
    app.include_router(service_categories_router)
    app.include_router(time_tracking_router)
    app.include_router(recurring_invoices_router)
    app.include_router(client_access_router)
    app.include_router(portal_files_router)
    app.include_router(project_uploads_router)
    app.include_router(kickoffs_router)
    app.include_router(kickoff_templates_router)
    app.include_router(imports_router)
    app.include_router(funnel_router)
    app.include_router(funnel_admin_router)
    app.include_router(exports_router)
    app.include_router(timeline_router)
    app.include_router(feedback_router)
    app.include_router(feedback_admin_router)
    app.include_router(admin_router)
    app.include_router(errors_router)
    app.include_router(errors_admin_router)
    app.include_router(search_router)

    return app


app = create_app()
