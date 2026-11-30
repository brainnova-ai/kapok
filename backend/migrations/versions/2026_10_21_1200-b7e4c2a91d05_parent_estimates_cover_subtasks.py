"""parent estimates cover subtasks

A parent's estimate used to be its own work, with its subtasks' added on top; now it
covers them. Adding the subtasks' estimates to each estimated parent keeps every task's
and project's total as it was (capped at the column's 10,000 hours). The subtasks that
count are those with the parent's archive state: an active parent's active ones, an
archived parent's that were archived with it (they come back when it's restored).

Revision ID: b7e4c2a91d05
Revises: e74902edf0b8
Create Date: 2026-10-21 12:00:00.000000+00:00

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7e4c2a91d05"
down_revision: str | Sequence[str] | None = "e74902edf0b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_SUBTASKS = """
    SELECT subtask.parent_id, sum(subtask.estimate_minutes) AS minutes
    FROM tasks AS subtask
    JOIN tasks AS parent ON parent.id = subtask.parent_id
    WHERE subtask.archived_at IS NOT DISTINCT FROM parent.archived_at
        AND subtask.estimate_minutes IS NOT NULL
    GROUP BY subtask.parent_id
"""


def upgrade() -> None:
    """Upgrade schema."""
    op.execute(f"""
        UPDATE tasks
        SET estimate_minutes = least(tasks.estimate_minutes + subtasks.minutes, 600000)
        FROM ({_SUBTASKS}) AS subtasks
        WHERE subtasks.parent_id = tasks.id AND tasks.estimate_minutes IS NOT NULL
    """)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(f"""
        UPDATE tasks
        SET estimate_minutes = greatest(tasks.estimate_minutes - subtasks.minutes, 0)
        FROM ({_SUBTASKS}) AS subtasks
        WHERE subtasks.parent_id = tasks.id AND tasks.estimate_minutes IS NOT NULL
    """)
