# Production image for binx-api.
#
# Build context is the repo root (`docker build -f apps/binx-api/Dockerfile .`)
# so a future shared root-level asset could be pulled in; today it only
# touches apps/binx-api/.
#
# Two stages: `builder` resolves the locked dependency set with uv into a
# venv, `runtime` copies just that venv + the app source into a slim image —
# no uv, no build toolchain, no dev dependency group in the final image.

FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim AS builder
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy

# Dependencies first, cached separately from app code so a source change
# doesn't invalidate the (slow) dependency resolution/download layer.
COPY apps/binx-api/pyproject.toml apps/binx-api/uv.lock ./
RUN uv sync --frozen --no-install-project --no-dev

COPY apps/binx-api/src ./src
COPY apps/binx-api/alembic ./alembic
COPY apps/binx-api/alembic.ini apps/binx-api/README.md ./
RUN uv sync --frozen --no-dev

FROM python:3.13-slim-bookworm AS runtime
WORKDIR /app
# DejaVu Sans: a Unicode TrueType font for the signed-proposal PDFs
# (modules/proposals/certificate_pdf.py), so signer names and proposal text in
# any script render instead of falling back to Latin-1.
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 appuser
COPY --from=builder --chown=appuser:appuser /app /app

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    WEBSOCKETS_MAX_LINE_LENGTH=65536

COPY --chown=appuser:appuser apps/binx-api/deploy/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# The commit this image was built from (CI passes the git SHA). Tags Sentry
# events and every row of the admin error log with the release. Last, so a
# new SHA only rebuilds this layer.
ARG SENTRY_RELEASE
ENV SENTRY_RELEASE=$SENTRY_RELEASE

USER appuser
EXPOSE 8000

# The entrypoint runs `alembic upgrade head` (a no-op once the DB is already
# current) before exec'ing uvicorn — keeps migrations in lock-step with each
# deploy without a separate one-off task. See main() in src/binx_api/__init__.py
# for why this bypasses it: that hardcodes uvicorn's --reload for local dev.
#
# --timeout-keep-alive: binx-web's server (Node ≥ 19) keeps idle connections to
# this API for 5s, and uvicorn's own default is also 5s. When both expire
# together, Node reuses a socket uvicorn has just closed and the page fails
# with ECONNRESET (a 500 for the visitor). The server must hold idle
# connections longer than its client does.
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["uvicorn", "binx_api.main:app", "--host", "0.0.0.0", "--port", "8000", "--timeout-keep-alive", "75"]
