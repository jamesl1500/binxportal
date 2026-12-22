from pydantic import BaseModel, EmailStr, Field

from binx_api.core.security import Password
from binx_api.modules.users.schemas import UserRead


class SignupRequest(BaseModel):
    # Optional — signup no longer asks for a handle up front. When omitted,
    # auth/service.py::signup derives one from the email address instead. A
    # user can still set their own from Profile later.
    user_name: str | None = Field(default=None, min_length=3, max_length=255)
    email: EmailStr
    full_name: str
    password: Password
    # Set when signup started from a client-portal invite link — carried
    # through to the verification email so it isn't lost. See
    # auth/service.py::signup and core/email.py::send_verification_email.
    portal_invite_token: str | None = None
    # A referring site or campaign tag, for the signup funnel report.
    signup_source: str | None = Field(default=None, max_length=200)


class SignupResponse(BaseModel):
    user: UserRead
    message: str


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class RefreshRequest(BaseModel):
    refresh_token: str


class LogoutRequest(BaseModel):
    refresh_token: str


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: Password


class VerifyEmailRequest(BaseModel):
    token: str


class VerifyEmailResponse(TokenPair):
    message: str


class VerifyEmailTokenInfo(BaseModel):
    email: EmailStr


class ResendVerificationRequest(BaseModel):
    email: EmailStr
    # Keeps a client's pending portal invite on the new link, as signup does.
    portal_invite_token: str | None = Field(default=None, max_length=512, pattern=r"^[A-Za-z0-9_-]+$")
    # Asked from the client portal: with no invite token to pass, the link
    # picks up the person's own pending invite.
    portal: bool = False


class MessageResponse(BaseModel):
    message: str


class PasswordChangedResponse(TokenPair):
    """Changing the password signs out every device; these tokens keep the
    one that asked signed in."""

    message: str


class RequestEmailChangeRequest(BaseModel):
    current_password: str
    new_email: EmailStr


class ConfirmEmailChangeRequest(BaseModel):
    token: str


class EmailChangeTokenInfo(BaseModel):
    new_email: EmailStr


class WsTicketResponse(BaseModel):
    """A short-lived token the browser passes on the websocket handshake —
    see core/security.py's create_ws_ticket."""

    ticket: str
