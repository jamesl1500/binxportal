"""composite indexes for the newest-first activity and notification feeds

Revision ID: c3e8a1f05b72
Revises: b7d2e91c4a53
"""

from alembic import op

revision = "c3e8a1f05b72"
down_revision = "b7d2e91c4a53"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_activity_logs_agency_id_created_at", "activity_logs", ["agency_id", "created_at"])
    op.create_index("ix_notifications_user_id_created_at", "notifications", ["user_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_notifications_user_id_created_at", table_name="notifications")
    op.drop_index("ix_activity_logs_agency_id_created_at", table_name="activity_logs")
