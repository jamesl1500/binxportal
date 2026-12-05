"""signup funnel: users.signup_source and funnel_daily_counts

Revision ID: b7d2e91c4a53
Revises: a1f4c7e9b2d6
"""

import sqlalchemy as sa
from alembic import op

revision = "b7d2e91c4a53"
down_revision = "a1f4c7e9b2d6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("signup_source", sa.String(length=100), nullable=True))
    op.create_table(
        "funnel_daily_counts",
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("event", sa.String(length=40), nullable=False),
        sa.Column("source", sa.String(length=100), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=True),
        sa.PrimaryKeyConstraint("day", "event", "source"),
    )


def downgrade() -> None:
    op.drop_table("funnel_daily_counts")
    op.drop_column("users", "signup_source")
