"""
Shared pytest fixtures for the binx-api test suite.

Test tiers (see tests/README.md for the full picture):

    tests/unit/         pure logic, no database  -> marker: unit
    tests/integration/  service layer + real DB  -> marker: integration
    tests/e2e/          full ASGI app over HTTP   -> marker: e2e
    tests/migrations/   Alembic round-trips       -> marker: migrations

Database strategy
-----------------
Everything that touches a database runs against a **real Postgres** test
database (matching production semantics: UUID columns, ``ON DELETE CASCADE``,
unique constraints raising ``IntegrityError``, ...). The URL comes from
``TEST_DATABASE_URL`` and defaults to a local ``binxportal_test`` database.

* The schema is built once per session from ``Base.metadata`` (the migrations
  get their own dedicated round-trip tests in ``tests/migrations`` and CI runs
  ``alembic check`` for model/migration drift, so the fast suite doesn't need
  to pay the migration cost).
* Each test runs inside a transaction that is **rolled back** on teardown, so
  tests never see each other's writes. The session is opened in
  ``join_transaction_mode="create_savepoint"`` so the application code's own
  ``session.commit()`` / ``session.rollback()`` calls resolve against a
  SAVEPOINT instead of the outer transaction — the rollback at teardown still
  wipes everything.

The whole session shares one event loop (configured in ``pyproject.toml``)
so the session-scoped async engine stays valid across every test.
"""

from __future__ import annotations

import io
import os
import re
from collections.abc import AsyncGenerator
from types import SimpleNamespace

# ---------------------------------------------------------------------------
# Environment must be pinned BEFORE anything imports ``binx_api`` — several
# modules read ``get_settings()`` at import time and cache an engine bound to
# whatever ``DATABASE_URL`` resolved to then.
# ---------------------------------------------------------------------------
_TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+asyncpg://binxapi:binxapi@localhost:5432/binxportal_test",
)
os.environ["DATABASE_URL"] = _TEST_DATABASE_URL
# Forced, like DATABASE_URL: PyJWT warns on an HMAC key under 32 bytes, and
# the suite runs with warnings as errors, so a shorter JWT_SECRET from CI or
# a developer's shell would fail every test that issues a token.
os.environ["JWT_SECRET"] = "test-secret-not-for-production-0123456789"
os.environ.setdefault("FRONTEND_URL", "http://frontend.test")
# The auth-endpoint rate limiter is off by default under test so unrelated
# tests can hammer /auth/login without tripping each other. The one test that
# exercises it (tests/e2e/test_auth_flow.py::TestRateLimiting) flips it on.
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")
# Forced (not setdefault) so a developer's .env with SES turned on for local
# testing can't make the suite send real email. tests/unit/test_email.py
# covers the SES path with a mocked client instead.
os.environ["SES_FROM_EMAIL"] = ""
# Same for Sentry: create_app() calls sentry_sdk.init() whenever SENTRY_DSN is
# set, so a developer's .env would otherwise report the suite's own errors
# (and traces) to the real project.
os.environ["SENTRY_DSN"] = ""
# And for the proxy secret, so a local .env can't change how rate-limit tests
# key their buckets. TestRateLimitClientIp sets it explicitly.
os.environ["PROXY_SHARED_SECRET"] = ""
os.environ["SES_ALLOWED_RECIPIENTS"] = ""
# Same for the other real third-party key a developer's .env carries: tests
# that need Places opt in by setting the key themselves and patching
# places_client._call_places, so the suite never depends on (or spends
# against) a real key.
os.environ["GOOGLE_PLACES_API_KEY"] = ""

import pytest  # noqa: E402
from botocore.exceptions import ClientError  # noqa: E402
from botocore.response import StreamingBody  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine  # noqa: E402
from sqlalchemy.pool import NullPool  # noqa: E402

from binx_api.core import storage as _storage  # noqa: E402
from binx_api.core import stripe_events as _stripe_events  # noqa: E402,F401
from binx_api.core.database import Base, get_db  # noqa: E402
from binx_api.core.security import create_access_token  # noqa: E402

# Import every module that defines ORM models so ``Base.metadata`` is complete
# before ``create_all``. Ordering doesn't matter — SQLAlchemy resolves the FKs.
from binx_api.modules.admin import models as _admin_models  # noqa: E402,F401
from binx_api.modules.agencies import models as _agency_models  # noqa: E402,F401
from binx_api.modules.ai import client as _ai_client  # noqa: E402
from binx_api.modules.ai import models as _ai_models  # noqa: E402,F401
from binx_api.modules.auth import models as _auth_models  # noqa: E402,F401
from binx_api.modules.billing import models as _billing_models  # noqa: E402,F401
from binx_api.modules.boards import models as _boards_models  # noqa: E402,F401
from binx_api.modules.client_access import models as _client_access_models  # noqa: E402,F401
from binx_api.modules.client_portal import models as _client_portal_models  # noqa: E402,F401
from binx_api.modules.errors import models as _errors_models  # noqa: E402,F401
from binx_api.modules.errors import store as _error_store  # noqa: E402
from binx_api.modules.feedback import models as _feedback_models  # noqa: E402,F401
from binx_api.modules.files import models as _file_models  # noqa: E402,F401
from binx_api.modules.funnel import models as _funnel_models  # noqa: E402,F401
from binx_api.modules.invoicing import models as _invoicing_models  # noqa: E402,F401
from binx_api.modules.kickoffs import models as _kickoffs_models  # noqa: E402,F401
from binx_api.modules.lead_portal import models as _lead_portal_models  # noqa: E402,F401
from binx_api.modules.leads import models as _leads_models  # noqa: E402,F401
from binx_api.modules.messaging import models as _messaging_models  # noqa: E402,F401
from binx_api.modules.project_files import models as _project_files_models  # noqa: E402,F401
from binx_api.modules.projects import models as _project_models  # noqa: E402,F401
from binx_api.modules.proposals import completion as _proposal_completion  # noqa: E402
from binx_api.modules.proposals import models as _proposals_models  # noqa: E402,F401
from binx_api.modules.services import models as _services_models  # noqa: E402,F401
from binx_api.modules.time_tracking import models as _time_tracking_models  # noqa: E402,F401
from binx_api.modules.timeline import models as _timeline_models  # noqa: E402,F401
from binx_api.modules.users import models as _user_models  # noqa: E402,F401
from binx_api.modules.users.models import User  # noqa: E402
from binx_api.modules.users.service import create_user  # noqa: E402

TEST_DATABASE_URL = _TEST_DATABASE_URL


# ---------------------------------------------------------------------------
# Engine + schema (session-scoped)
# ---------------------------------------------------------------------------


@pytest.fixture(scope="session")
async def engine() -> AsyncGenerator:
    """One async engine for the whole test session.

    ``NullPool`` keeps every connection short-lived, which sidesteps the
    "attached to a different event loop" class of asyncpg bug that a pooled
    connection can hit when it outlives the test that first opened it.
    """
    eng = create_async_engine(TEST_DATABASE_URL, poolclass=NullPool)
    yield eng
    await eng.dispose()


async def _reset_public_schema(conn) -> None:
    """``DROP SCHEMA public CASCADE`` — the one wipe that doesn't care about
    FK ordering, circular FKs (``project_task_comments`` <-> its attachments
    table), or leftover enum types (``token_purpose``). Far more robust than
    ``Base.metadata.drop_all`` for a throwaway Postgres database.
    """
    await conn.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
    await conn.execute(text("CREATE SCHEMA public"))
    # Lives in public, so the drop above takes it too. The migration
    # c3f9a1d27e48 creates it in real databases; global search needs it.
    await conn.execute(text("CREATE EXTENSION IF NOT EXISTS pg_trgm"))


@pytest.fixture(scope="session", autouse=True)
async def _schema(engine) -> AsyncGenerator[None]:
    """Build the schema once from ``Base.metadata`` up front, wipe it at the
    end. Wiping first makes a crashed previous run self-healing."""
    async with engine.begin() as conn:
        await _reset_public_schema(conn)
        await conn.run_sync(Base.metadata.create_all)
    yield
    async with engine.begin() as conn:
        await _reset_public_schema(conn)


# ---------------------------------------------------------------------------
# Per-test transaction (function-scoped)
# ---------------------------------------------------------------------------


@pytest.fixture
async def db_session(engine, _schema) -> AsyncGenerator[AsyncSession]:
    """A session wrapped in a transaction that is rolled back after the test.

    The application's service functions call ``session.commit()`` freely;
    ``join_transaction_mode="create_savepoint"`` turns each of those into a
    SAVEPOINT release/re-open, so the data is visible within the test but the
    single outer ``rollback()`` below still undoes everything.
    """
    connection = await engine.connect()
    transaction = await connection.begin()
    session = AsyncSession(
        bind=connection,
        expire_on_commit=False,
        join_transaction_mode="create_savepoint",
    )
    # The error log writes in a session of its own (the failing request's
    # may be broken). Bind that to this same connection so what it records
    # is visible to the test and is rolled back with everything else.
    default_error_sessions = _error_store.session_factory
    _error_store.session_factory = lambda: AsyncSession(
        bind=connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    # Same for the work a signature sets off after its response.
    default_completion_sessions = _proposal_completion.session_factory
    _proposal_completion.session_factory = _error_store.session_factory
    try:
        yield session
    finally:
        _error_store.session_factory = default_error_sessions
        _proposal_completion.session_factory = default_completion_sessions
        await session.close()
        await transaction.rollback()
        await connection.close()


@pytest.fixture(autouse=True)
def _error_log_needs_a_database(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> None:
    """A test without ``db_session`` has no rolled-back connection for the
    error log to write to (see db_session above), so the log is off there
    rather than writing through the app's real engine. Background pruning
    is always off: it would share the test's connection from another task.
    Tests call ``store.prune`` directly instead."""
    monkeypatch.setattr(_error_store, "_maybe_prune", lambda now: None)
    if "db_session" not in request.fixturenames:
        monkeypatch.setattr(_error_store.settings, "error_store_enabled", False)


# ---------------------------------------------------------------------------
# ASGI app + HTTP client (e2e)
# ---------------------------------------------------------------------------


@pytest.fixture
async def app(db_session: AsyncSession) -> AsyncGenerator:
    """The real FastAPI app with ``get_db`` overridden to hand out the
    test's rolled-back session, so an HTTP request and the test assertions
    that follow it see the same data."""
    from binx_api.main import app as fastapi_app

    async def _override_get_db() -> AsyncGenerator[AsyncSession]:
        yield db_session

    fastapi_app.dependency_overrides[get_db] = _override_get_db
    yield fastapi_app
    fastapi_app.dependency_overrides.clear()


@pytest.fixture
async def client(app) -> AsyncGenerator[AsyncClient]:
    """Unauthenticated HTTP client bound to the ASGI app (no real socket)."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client


# ---------------------------------------------------------------------------
# Users & authentication
# ---------------------------------------------------------------------------

DEFAULT_PASSWORD = "correct horse battery staple"  # noqa: S105 - test fixture, not a real secret


@pytest.fixture
async def user(db_session: AsyncSession) -> User:
    """A verified, active user — the common starting point for e2e tests."""
    account = await create_user(
        db_session,
        user_name="alice",
        email="alice@example.com",
        full_name="Alice Anderson",
        password=DEFAULT_PASSWORD,
    )
    account.is_verified = True
    await db_session.commit()
    await db_session.refresh(account)
    return account


@pytest.fixture
async def other_user(db_session: AsyncSession) -> User:
    """A second verified user, for "someone else" / permission-boundary tests."""
    account = await create_user(
        db_session,
        user_name="bob",
        email="bob@example.com",
        full_name="Bob Baker",
        password=DEFAULT_PASSWORD,
    )
    account.is_verified = True
    await db_session.commit()
    await db_session.refresh(account)
    return account


def auth_headers(account: User) -> dict[str, str]:
    """A ``Bearer`` header carrying a valid access token for ``account`` —
    the same shape ``core.security.create_access_token`` issues at login."""
    token = create_access_token(subject=str(account.id), extra_claims={"type": "access", "role": account.role})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def auth_client(client: AsyncClient, user: User) -> AsyncClient:
    """``client`` pre-authenticated as the ``user`` fixture."""
    client.headers.update(auth_headers(user))
    return client


# ---------------------------------------------------------------------------
# AI safety net
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def _generous_plan_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    """Lift every *count* cap (agencies / clients / projects / leads / members)
    on all plans so the wider suite — which routinely builds several agencies
    per owner and many clients/projects — isn't tripped by billing limits.

    Left untouched: the AI budget/cap ceilings (so ai_client tests still see
    the real per-tier values). A test that specifically exercises a limit
    monkeypatches that one plan back to a tight value.
    """
    import dataclasses

    from binx_api.modules.billing import models as billing_models

    big = 10_000
    for key, plan in billing_models.PLANS.items():
        monkeypatch.setitem(
            billing_models.PLANS,
            key,
            dataclasses.replace(
                plan,
                max_owned_agencies=big,
                max_clients=big,
                max_active_projects=big,
                max_leads=big,
                max_team_members=big,
            ),
        )


@pytest.fixture(autouse=True)
def _no_real_anthropic_calls(monkeypatch: pytest.MonkeyPatch) -> None:
    """Forces ``ANTHROPIC_API_KEY`` unset for every test, regardless of what a
    developer's local ``.env`` has configured, so a test can never silently
    make a real (billed, slow, network-dependent) Claude API call. Tests that
    exercise the "configured" path set ``ai_client.settings.anthropic_api_key``
    back to a fake value themselves *and* monkeypatch ``_call_anthropic`` —
    see tests/integration/test_ai_client.py.
    """
    monkeypatch.setattr(_ai_client.settings, "anthropic_api_key", None)


@pytest.fixture(autouse=True)
def _no_real_stripe_calls(monkeypatch: pytest.MonkeyPatch) -> None:
    """Forces every Stripe secret unset for every test, regardless of a
    developer's local ``.env`` — mirrors ``_no_real_anthropic_calls`` above.
    Tests that exercise the "configured" path set the relevant
    ``binx_api.core.stripe_client.settings`` attribute back to a fake value
    *and* monkeypatch the specific ``stripe_client`` wrapper(s) they need —
    see tests/integration/test_billing_stripe.py.
    """
    from binx_api.core import stripe_client as _stripe_client

    monkeypatch.setattr(_stripe_client.settings, "stripe_secret_key", None)
    monkeypatch.setattr(_stripe_client.settings, "stripe_webhook_secret", None)
    monkeypatch.setattr(_stripe_client.settings, "stripe_connect_webhook_secret", None)
    monkeypatch.setattr(_stripe_client.settings, "stripe_connect_account_webhook_secret", None)


# ---------------------------------------------------------------------------
# Email capture
# ---------------------------------------------------------------------------

_TOKEN_RE = re.compile(r"[?&]token=([A-Za-z0-9_\-]+)")


@pytest.fixture
def email_outbox(monkeypatch: pytest.MonkeyPatch) -> list[SimpleNamespace]:
    """Collects every email the code tries to send, instead of logging it.

    Patches ``core.email.send_email`` — the low-level sink that every
    ``send_*_email`` helper funnels through — so the link-building logic still
    runs and the token can be pulled back out of the body with
    ``extract_token``.
    """
    outbox: list[SimpleNamespace] = []

    async def _capture(*, to: str, subject: str, body: str, html: str | None = None, attachments=None) -> None:
        outbox.append(SimpleNamespace(to=to, subject=subject, body=body, html=html, attachments=attachments or []))

    monkeypatch.setattr("binx_api.core.email.send_email", _capture)
    return outbox


def extract_token(body: str) -> str:
    """Pull the ``token=...`` value out of a captured email body."""
    match = _TOKEN_RE.search(body)
    assert match is not None, f"no token= found in email body: {body!r}"
    return match.group(1)


# ---------------------------------------------------------------------------
# S3 uploads
# ---------------------------------------------------------------------------

FAKE_BUCKET = "binxportal-uploads-test"


class FakeS3:
    """In-memory stand-in for the boto3 S3 client — just the calls
    ``core/storage.py`` makes, with S3's own response shapes (a real
    botocore ``StreamingBody``, ``NoSuchKey``, 1000-key list pages)."""

    def __init__(self) -> None:
        self.objects: dict[tuple[str, str], tuple[bytes, str]] = {}
        self.delete_objects_calls = 0
        self.uploads: dict[str, dict] = {}

    def put_object(self, *, Bucket: str, Key: str, Body: bytes, ContentType: str) -> dict:  # noqa: N803
        self.objects[(Bucket, Key)] = (Body, ContentType)
        return {}

    def create_multipart_upload(self, *, Bucket: str, Key: str, ContentType: str) -> dict:  # noqa: N803
        upload_id = f"upload-{len(self.uploads) + 1}"
        self.uploads[upload_id] = {"at": (Bucket, Key), "type": ContentType, "parts": {}}
        return {"UploadId": upload_id}

    def _upload(self, upload_id: str, operation: str) -> dict:
        if upload_id not in self.uploads:
            raise ClientError({"Error": {"Code": "NoSuchUpload", "Message": "missing"}}, operation)
        return self.uploads[upload_id]

    def upload_part(self, *, Bucket: str, Key: str, UploadId: str, PartNumber: int, Body: bytes) -> dict:  # noqa: N803
        self._upload(UploadId, "UploadPart")["parts"][PartNumber] = Body
        return {"ETag": f'"{PartNumber}"'}

    def list_parts(self, *, Bucket: str, Key: str, UploadId: str) -> dict:  # noqa: N803
        parts = sorted(self._upload(UploadId, "ListParts")["parts"].items())
        # Like S3, no "Parts" at all when there are none.
        return {"Parts": [{"PartNumber": n, "ETag": f'"{n}"', "Size": len(b)} for n, b in parts]} if parts else {}

    def complete_multipart_upload(self, *, Bucket: str, Key: str, UploadId: str, MultipartUpload: dict) -> dict:  # noqa: N803
        upload = self._upload(UploadId, "CompleteMultipartUpload")
        assert [p["ETag"] for p in MultipartUpload["Parts"]] == [
            f'"{p["PartNumber"]}"' for p in MultipartUpload["Parts"]
        ]
        body = b"".join(upload["parts"][p["PartNumber"]] for p in MultipartUpload["Parts"])
        self.objects[(Bucket, Key)] = (body, upload["type"])
        del self.uploads[UploadId]
        return {}

    def abort_multipart_upload(self, *, Bucket: str, Key: str, UploadId: str) -> dict:  # noqa: N803
        self._upload(UploadId, "AbortMultipartUpload")
        del self.uploads[UploadId]
        return {}

    def get_object(self, *, Bucket: str, Key: str, Range: str | None = None) -> dict:  # noqa: N803
        if (Bucket, Key) not in self.objects:
            raise ClientError({"Error": {"Code": "NoSuchKey", "Message": "missing"}}, "GetObject")
        body, content_type = self.objects[(Bucket, Key)]
        total, extra = len(body), {}
        if Range:
            first, _, last = Range.removeprefix("bytes=").partition("-")
            start, end = int(first), min(int(last or total - 1), total - 1)
            if start >= total:
                raise ClientError({"Error": {"Code": "InvalidRange", "Message": "no"}}, "GetObject")
            body, extra = body[start : end + 1], {"ContentRange": f"bytes {start}-{end}/{total}"}
        return {
            **extra,
            "Body": StreamingBody(io.BytesIO(body), len(body)),
            "ContentLength": len(body),
            "ContentType": content_type,
            "ETag": f'"{len(body)}"',
        }

    def copy_object(self, *, Bucket: str, Key: str, CopySource: dict) -> dict:  # noqa: N803
        source = (CopySource["Bucket"], CopySource["Key"])
        if source not in self.objects:
            raise ClientError({"Error": {"Code": "NoSuchKey", "Message": "missing"}}, "CopyObject")
        self.objects[(Bucket, Key)] = self.objects[source]
        return {}

    def delete_object(self, *, Bucket: str, Key: str) -> dict:  # noqa: N803
        self.objects.pop((Bucket, Key), None)
        return {}

    def delete_objects(self, *, Bucket: str, Delete: dict) -> dict:  # noqa: N803
        assert len(Delete["Objects"]) <= 1000, "S3 rejects more than 1000 keys per DeleteObjects"
        self.delete_objects_calls += 1
        for obj in Delete["Objects"]:
            self.objects.pop((Bucket, obj["Key"]), None)
        return {}

    def get_paginator(self, operation: str) -> SimpleNamespace:
        assert operation == "list_objects_v2"

        def paginate(*, Bucket: str, Prefix: str):  # noqa: N803
            keys = sorted(k for b, k in self.objects if b == Bucket and k.startswith(Prefix))
            for start in range(0, len(keys), 1000):
                yield {"Contents": [{"Key": k} for k in keys[start : start + 1000]]}

        return SimpleNamespace(paginate=paginate)

    def keys(self) -> list[str]:
        return sorted(k for _b, k in self.objects)


@pytest.fixture
def fake_s3(monkeypatch: pytest.MonkeyPatch) -> FakeS3:
    """Switches uploads to S3 mode (``UPLOAD_BUCKET`` set) against a FakeS3."""
    fake = FakeS3()
    monkeypatch.setattr(_storage.settings, "upload_bucket", FAKE_BUCKET)
    monkeypatch.setattr(_storage, "_s3_client", fake)
    return fake
