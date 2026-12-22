"""auth_tokens: rename the 'email_change' token purpose to 'EMAIL_CHANGE'

8f0607081cb0 added the value in lowercase, but the model stores enum *names*
like the other three (EMAIL_VERIFICATION, ...), so every email-change request
failed on a migrated database. No row can hold the old value for that reason.

Revision ID: e9a3d5c71f48
Revises: d4f7b2a916ce
"""

from alembic import op

revision = "e9a3d5c71f48"
down_revision = "d4f7b2a916ce"
branch_labels = None
depends_on = None


def _rename(old: str, new: str) -> None:
    """Skipped where ``new`` already exists (a database fixed by hand)."""
    op.execute(
        f"""
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_enum WHERE enumtypid = 'token_purpose'::regtype AND enumlabel = '{new}'
            ) THEN
                ALTER TYPE token_purpose RENAME VALUE '{old}' TO '{new}';
            END IF;
        END
        $$
        """
    )


def upgrade() -> None:
    _rename("email_change", "EMAIL_CHANGE")


def downgrade() -> None:
    _rename("EMAIL_CHANGE", "email_change")
