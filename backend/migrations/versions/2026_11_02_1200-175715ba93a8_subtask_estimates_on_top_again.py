"""subtask estimates on top again

Undoes b7e4c2a91d05 by team decision: a parent's estimate is its own work again, with its
subtasks' added on top. Taking the subtasks' estimates out of each estimated parent keeps
every task's and project's total as it was, unless the subtasks already went over their
parent (imported that way): the parent's own is then 0 and its total the subtasks'. The
subtasks that count are those with the parent's archive state, as in b7e4c2a91d05.

Revision ID: 175715ba93a8
Revises: c9adc8356ed7
Create Date: 2026-11-02 12:00:00.000000+00:00

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "175715ba93a8"
down_revision: str | Sequence[str] | None = "c9adc8356ed7"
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
        SET estimate_minutes = greatest(tasks.estimate_minutes - subtasks.minutes, 0)
        FROM ({_SUBTASKS}) AS subtasks
        WHERE subtasks.parent_id = tasks.id AND tasks.estimate_minutes IS NOT NULL
    """)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(f"""
        UPDATE tasks
        SET estimate_minutes = least(tasks.estimate_minutes + subtasks.minutes, 600000)
        FROM ({_SUBTASKS}) AS subtasks
        WHERE subtasks.parent_id = tasks.id AND tasks.estimate_minutes IS NOT NULL
    """)
