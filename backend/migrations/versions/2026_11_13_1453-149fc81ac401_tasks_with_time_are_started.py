"""tasks with time are started

Revision ID: 149fc81ac401
Revises: bc6893abc4ea
Create Date: 2026-11-13 14:53:20.897864+00:00

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "149fc81ac401"
down_revision: str | Sequence[str] | None = "bc6893abc4ea"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    # Time on a task means work on it (tasks.service.mark_started does this from now on):
    # a task still "Not started" with time of its own or on a subtask is "In progress".
    op.execute("""
        UPDATE tasks t SET status = 'in_progress'
        WHERE t.status = 'not_started' AND EXISTS (
            SELECT 1 FROM time_entries e JOIN tasks s ON s.id = e.task_id
            WHERE e.archived_at IS NULL AND (s.id = t.id OR s.parent_id = t.id)
        )
    """)


def downgrade() -> None:
    """Downgrade schema."""
    # Nothing to undo: which tasks were "Not started" before isn't kept.
