"""Stripe **Connect** webhooks — events on a connected account (an agency's
own Stripe account). Two separate endpoints, each with its own signing
secret, from the platform-billing webhook (billing/webhooks_router.py) and
from each other:

- ``/connect``: the v1 webhook endpoint, for client-invoice payments. These
  are still v1 Checkout Sessions regardless of the connected account's own
  API version. ``handle_invoice_checkout_event`` lists the events. Recording
  is shared with the portal's return-page confirmation via
  ``service.record_checkout_payment``, which is idempotent.
- ``/connect-account``: the v2 Core Account event destination. Thin events,
  so the handler fetches the current Account itself rather than reading one
  embedded in the payload. See ``ACCOUNT_EVENT_PREFIXES`` for which ones.

See ``core/stripe_events.py`` for signature verification + replay protection.
"""

from __future__ import annotations

import stripe
from fastapi import APIRouter, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core.config import get_settings
from binx_api.core.dependencies import DbSession
from binx_api.core.stripe_events import event_object, verify_and_dedupe, verify_and_dedupe_thin_event
from binx_api.modules.invoicing import service

router = APIRouter(prefix="/webhooks/stripe", tags=["invoicing-webhooks"])
settings = get_settings()


async def handle_invoice_checkout_event(db: AsyncSession, event: stripe.Event) -> None:
    """What each Checkout event means for a client's invoice. Shared with the
    platform endpoint, which local setups can also receive these on."""
    match event.type:
        # The second is how an async payment method (e.g. a bank debit)
        # reports settling after the session itself completed as "unpaid".
        case "checkout.session.completed" | "checkout.session.async_payment_succeeded":
            if session := event_object(event, stripe.checkout.Session):
                if session.payment_status == "unpaid":
                    await service.mark_payment_processing(db, session)
                else:
                    await service.record_checkout_payment(db, session)
        case "checkout.session.async_payment_failed":
            if session := event_object(event, stripe.checkout.Session):
                await service.handle_failed_checkout_payment(db, session)
        case "checkout.session.expired":
            # The client left without paying (Stripe closes a session after a
            # day). Nothing was charged or recorded, and paying again always
            # starts a new session, so the invoice simply stays open.
            pass


# Stripe names the changed part in brackets, and card payments going live is
# ``v2.core.account[configuration.merchant].capability_status_updated``. Plain
# ``v2.core.account.updated`` only covers top-level fields like the name, so
# listening for that alone misses onboarding entirely. Any of them is a reason
# to re-read the account; other objects (``v2.core.account_link`` …) aren't.
ACCOUNT_EVENT_PREFIXES = ("v2.core.account.", "v2.core.account[")


@router.post("/connect")
async def connect_webhook(request: Request, db: DbSession) -> Response:
    event = await verify_and_dedupe(request, db, settings.stripe_connect_webhook_secret)
    if event is None:
        return Response(status_code=200)

    await handle_invoice_checkout_event(db, event)
    await db.commit()  # keep the dedupe ledger row even when there was nothing to record
    return Response(status_code=200)


@router.post("/connect-account")
async def connect_account_webhook(request: Request, db: DbSession) -> Response:
    notification = await verify_and_dedupe_thin_event(request, db, settings.stripe_connect_account_webhook_secret)
    if notification is None:
        return Response(status_code=200)

    related = getattr(notification, "related_object", None)
    if notification.type.startswith(ACCOUNT_EVENT_PREFIXES) and related is not None:
        await service.refresh_connect_account(db, related.id)

    return Response(status_code=200)
