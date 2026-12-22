"""approval links: sign off a canvas card without a portal account

Revision ID: a4d9e1c7b253
Revises: f2b6c8d04e17
"""

import sqlalchemy as sa

from alembic import op

revision = "a4d9e1c7b253"
down_revision = "f2b6c8d04e17"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "approval_links",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("token", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=True),
        sa.ForeignKeyConstraint(["item_id"], ["board_items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_approval_links_item_id"), "approval_links", ["item_id"], unique=True)
    op.create_index(op.f("ix_approval_links_token"), "approval_links", ["token"], unique=True)


def downgrade() -> None:
    op.drop_table("approval_links")
