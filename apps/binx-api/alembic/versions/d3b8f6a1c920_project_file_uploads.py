"""Project files: mark the ones clients add, and track uploads in progress

Revision ID: d3b8f6a1c920
Revises: c7e2a5f18d94
Create Date: 2026-12-22

"""

import sqlalchemy as sa

from alembic import op

revision = "d3b8f6a1c920"
down_revision = "c7e2a5f18d94"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("project_files", sa.Column("from_client", sa.Boolean(), server_default=sa.false(), nullable=False))
    # What clients already added through the canvas or a kickoff form. Someone
    # who is also on the agency's team is left out: their files may be internal.
    op.execute(
        """
        UPDATE project_files AS f SET from_client = true
        FROM projects AS p
        WHERE p.id = f.project_id
          AND EXISTS (
            SELECT 1 FROM client_contacts AS c WHERE c.client_id = p.client_id AND c.user_id = f.uploaded_by_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM agency_members AS m WHERE m.agency_id = p.agency_id AND m.user_id = f.uploaded_by_id
          )
        """
    )
    op.create_table(
        "file_uploads",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=True),
        sa.Column("uploaded_by_id", sa.Uuid(), nullable=True),
        sa.Column("from_client", sa.Boolean(), nullable=False),
        sa.Column("file_name", sa.String(length=255), nullable=False),
        sa.Column("mime_type", sa.String(length=255), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("storage_path", sa.String(length=1024), nullable=False),
        sa.Column("storage_upload_id", sa.String(length=1024), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=True),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["uploaded_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_file_uploads_project_id"), "file_uploads", ["project_id"])


def downgrade() -> None:
    op.drop_table("file_uploads")
    op.drop_column("project_files", "from_client")
