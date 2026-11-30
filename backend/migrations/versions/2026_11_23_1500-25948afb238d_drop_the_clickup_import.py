"""drop the clickup import

Revision ID: 25948afb238d
Revises: 0b094b32f065
Create Date: 2026-11-23 15:00:00.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "25948afb238d"
down_revision: str | Sequence[str] | None = "0b094b32f065"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_table("import_links")
    # Tasks taken over from another tool keep saying so, without naming it.
    op.execute(
        "UPDATE activity_events SET new_value = '\"import\"'::jsonb"
        " WHERE kind = 'created' AND new_value = '\"clickup\"'::jsonb"
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(
        "UPDATE activity_events SET new_value = '\"clickup\"'::jsonb"
        " WHERE kind = 'created' AND new_value = '\"import\"'::jsonb"
    )
    op.create_table(
        "import_links",
        sa.Column("id", sa.Uuid(), server_default=sa.text("uuidv7()"), nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("external_id", sa.String(length=100), nullable=False),
        sa.Column("local_id", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("synced_hash", sa.String(length=64), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_import_links")),
        sa.UniqueConstraint(
            "source", "kind", "external_id", name=op.f("uq_import_links_source_kind_external_id")
        ),
    )
