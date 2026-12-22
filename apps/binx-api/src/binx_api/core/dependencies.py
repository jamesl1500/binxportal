import uuid
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from binx_api.core.database import get_db
from binx_api.core.errors import bind_user
from binx_api.core.security import decode_access_token
from binx_api.modules.users.models import User
from binx_api.modules.users.service import get_user_by_id

bearer_scheme = HTTPBearer(auto_error=False)

DbSession = Annotated[AsyncSession, Depends(get_db)]


async def get_current_user(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> User:
    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None:
        raise credentials_error

    payload = decode_access_token(credentials.credentials)
    if payload is None or payload.get("type") != "access" or "sub" not in payload:
        raise credentials_error

    try:
        user_id = uuid.UUID(payload["sub"])
    except ValueError:
        raise credentials_error from None

    user = await get_user_by_id(db, user_id)
    if user is None or not user.is_active:
        raise credentials_error
    # Issued before the account's sessions were revoked. Tokens from before
    # this claim existed count as version 0, which is where accounts start.
    if payload.get("sv", 0) != user.session_version:
        raise credentials_error
    # Any error from here on in the request is attributed to this user, in
    # Sentry (by id) and in the admin error log.
    bind_user(user.id, role=user.role)
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_role(*roles: str):
    """Dependency factory: use as Depends(require_role("admin")) to gate an endpoint by role."""

    async def dependency(current_user: CurrentUser) -> User:
        if current_user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
        return current_user

    return dependency
