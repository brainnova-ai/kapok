"""parent estimates cover subtasks again

Undoes 175715ba93a8 by team decision: a parent's estimate covers its subtasks' again, as
after b7e4c2a91d05. Adding the subtasks' estimates to each estimated parent keeps every
task's and project's total as it was (capped at the column's 10,000 hours). A parent that
175715ba93a8 set to 0 (its subtasks went over it) now covers exactly its subtasks. The
subtasks that count are those with the parent's archive state, as in b7e4c2a91d05.

Revision ID: 723fa1817862
Revises: 175715ba93a8
Create Date: 2026-11-03 12:00:00.000000+00:00

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "723fa1817862"
down_revision: str | Sequence[str] | None = "175715ba93a8"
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
