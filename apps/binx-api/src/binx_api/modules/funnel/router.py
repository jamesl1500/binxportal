from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from binx_api.core.dependencies import DbSession, require_role
from binx_api.core.rate_limit import limiter
from binx_api.modules.funnel import service
from binx_api.modules.funnel.models import EVENT_DEMO_FINISHED, EVENT_DEMO_STARTED, EVENT_SIGNUP_VIEWED
from binx_api.modules.funnel.schemas import DemoEventCreate, FunnelReport, SignupViewCreate
from binx_api.modules.users.models import ROLE_ADMIN, User

router = APIRouter(prefix="/funnel", tags=["funnel"])
admin_router = APIRouter(prefix="/admin/funnel", tags=["admin"])


@router.post("/signup-view", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit("30/hour")
async def record_signup_view(request: Request, db: DbSession, data: SignupViewCreate) -> None:
    await service.record_event(db, EVENT_SIGNUP_VIEWED, data.source)


@router.post("/demo", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit("30/hour")
async def record_demo_event(request: Request, db: DbSession, data: DemoEventCreate) -> None:
    event = EVENT_DEMO_STARTED if data.step == "started" else EVENT_DEMO_FINISHED
    await service.record_event(db, event, data.source)


@admin_router.get("", response_model=FunnelReport)
async def funnel_report(
    db: DbSession,
    _admin: Annotated[User, Depends(require_role(ROLE_ADMIN))],
    days: Annotated[int, Query(ge=1, le=365)] = 30,
) -> dict:
    return await service.funnel_report(db, days=days)
