"""users: session_version (revokes access tokens) and was_portal_contact

Revision ID: f2b6c8d04e17
Revises: e9a3d5c71f48
"""

import sqlalchemy as sa

from alembic import op

revision = "f2b6c8d04e17"
down_revision = "e9a3d5c71f48"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("session_version", sa.Integer(), server_default="0", nullable=False))
    op.add_column("users", sa.Column("was_portal_contact", sa.Boolean(), server_default=sa.false(), nullable=False))
    # Current contacts, and past ones as far as their invitations still show.
    op.execute(
        """
        UPDATE users SET was_portal_contact = true
        WHERE EXISTS (SELECT 1 FROM client_contacts c WHERE c.user_id = users.id)
           OR EXISTS (
               SELECT 1 FROM client_invitations i
               WHERE i.status = 'accepted' AND lower(i.email) = lower(users.email)
           )
        """
    )


def downgrade() -> None:
    op.drop_column("users", "was_portal_contact")
    op.drop_column("users", "session_version")
