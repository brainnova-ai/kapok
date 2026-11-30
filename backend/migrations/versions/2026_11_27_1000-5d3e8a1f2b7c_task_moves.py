"""task moves in the history

Revision ID: 5d3e8a1f2b7c
Revises: 25948afb238d
Create Date: 2026-11-27 10:00:00.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

ACTIVITY_KINDS_BEFORE = (
    "created",
    "archived",
    "restored",
    "title",
    "description",
    "status",
    "start_date",
    "due_date",
    "billable",
    "category",
    "estimate",
    "waiting",
    "follow_up",
    "assignees",
    "blockers",
    "repeat",
)

# revision identifiers, used by Alembic.
revision: str = "5d3e8a1f2b7c"
down_revision: str | Sequence[str] | None = "25948afb238d"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.execute("ALTER TYPE activity_kind ADD VALUE 'moved' AFTER 'repeat'")


def downgrade() -> None:
    """Downgrade schema."""
    # Postgres can't drop an enum value, so the type is rebuilt without it.
    op.execute("DELETE FROM activity_events WHERE kind = 'moved'")
    op.execute("ALTER TYPE activity_kind RENAME TO activity_kind_old")
    sa.Enum(*ACTIVITY_KINDS_BEFORE, name="activity_kind").create(op.get_bind())
    op.execute(
        "ALTER TABLE activity_events ALTER COLUMN kind TYPE activity_kind "
        "USING kind::text::activity_kind"
    )
    op.execute("DROP TYPE activity_kind_old")
