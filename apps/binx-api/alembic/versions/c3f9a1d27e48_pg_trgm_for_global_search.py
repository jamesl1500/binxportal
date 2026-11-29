"""pg_trgm for global search

Global search ranks near-misses ("redesgin" for "redesign") with pg_trgm's
word_similarity. A trusted extension since Postgres 13, so the database
owner can create it without superuser rights (RDS included).

Revision ID: c3f9a1d27e48
Revises: b8e41f2c7a93
Create Date: 2026-11-29 15:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3f9a1d27e48"
down_revision: str | Sequence[str] | None = "b8e41f2c7a93"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")


def downgrade() -> None:
    op.execute("DROP EXTENSION IF EXISTS pg_trgm")
