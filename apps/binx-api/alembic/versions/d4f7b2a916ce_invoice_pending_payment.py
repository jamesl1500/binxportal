"""an online invoice payment that is still processing (e.g. a bank debit)

Revision ID: d4f7b2a916ce
Revises: c3e8a1f05b72
"""

import sqlalchemy as sa

from alembic import op

revision = "d4f7b2a916ce"
down_revision = "c3e8a1f05b72"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("invoices", sa.Column("pending_checkout_session_id", sa.String(length=255), nullable=True))
    op.add_column("invoices", sa.Column("payment_processing_since", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("invoices", "payment_processing_since")
    op.drop_column("invoices", "pending_checkout_session_id")
