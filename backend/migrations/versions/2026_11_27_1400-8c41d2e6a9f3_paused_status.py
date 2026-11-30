"""the status paused replaces waiting

Revision ID: 8c41d2e6a9f3
Revises: 5d3e8a1f2b7c
Create Date: 2026-11-27 14:00:00.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

TASK_STATUSES_BEFORE = ("not_started", "in_progress", "done", "closed")

# revision identifiers, used by Alembic.
revision: str = "8c41d2e6a9f3"
down_revision: str | Sequence[str] | None = "5d3e8a1f2b7c"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    # A new enum value can't be used in the transaction that adds it.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE task_status ADD VALUE IF NOT EXISTS 'paused' AFTER 'in_progress'")

    # A waiting task's note and follow-up date stay as a comment on it, by whoever last
    # changed the waiting (else the task's creator).
    op.execute("""
        INSERT INTO comments (project_id, task_id, author_id, body_md)
        SELECT t.project_id, t.id,
            COALESCE(
                (SELECT e.actor_id FROM activity_events e
                 WHERE e.task_id = t.id AND e.kind IN ('waiting', 'follow_up')
                 ORDER BY e.id DESC LIMIT 1),
                t.created_by_id
            ),
            'Notiz aus „Wartet auf Kunde/Interne Klärung“: '
                || CASE WHEN t.waiting_note <> '' THEN t.waiting_note ELSE '-' END
                || CASE WHEN t.follow_up_on IS NOT NULL
                    THEN ' (Wiedervorlage: ' || to_char(t.follow_up_on, 'DD.MM.YYYY') || ')'
                    ELSE '' END
        FROM tasks t
        WHERE t.waiting_since IS NOT NULL
          AND (t.waiting_note <> '' OR t.follow_up_on IS NOT NULL)
    """)
    op.execute("""
        UPDATE tasks SET status = 'paused'
        WHERE waiting_since IS NOT NULL AND status IN ('not_started', 'in_progress')
    """)
    # Saved views that filtered on waiting now filter on the status.
    op.execute("""
        UPDATE saved_views
        SET filters = CASE WHEN filters ? 'status' THEN filters - 'waiting'
            ELSE (filters - 'waiting') || '{"status": "paused"}'::jsonb END
        WHERE filters ? 'waiting'
    """)
    op.drop_constraint(op.f("ck_tasks_waiting_fields"), "tasks", type_="check")
    op.drop_column("tasks", "follow_up_on")
    op.drop_column("tasks", "waiting_note")
    op.drop_column("tasks", "waiting_since")


def downgrade() -> None:
    """Downgrade schema."""
    op.add_column("tasks", sa.Column("waiting_since", sa.DateTime(timezone=True), nullable=True))
    op.add_column(
        "tasks", sa.Column("waiting_note", sa.String(length=500), server_default="", nullable=False)
    )
    op.add_column("tasks", sa.Column("follow_up_on", sa.Date(), nullable=True))
    op.create_check_constraint(
        op.f("ck_tasks_waiting_fields"),
        "tasks",
        "waiting_since IS NOT NULL OR (waiting_note = '' AND follow_up_on IS NULL)",
    )
    # Paused tasks wait again (in progress); the comments made from notes stay.
    op.execute(
        "UPDATE tasks SET waiting_since = updated_at, status = 'in_progress'"
        " WHERE status = 'paused'"
    )
    op.execute("UPDATE notifications SET status = 'in_progress' WHERE status = 'paused'")
    op.execute("""
        UPDATE saved_views SET filters = (filters - 'status') || '{"waiting": true}'::jsonb
        WHERE filters ->> 'status' = 'paused'
    """)
    # Postgres can't drop an enum value, so the type is rebuilt without it.
    op.execute("ALTER TYPE task_status RENAME TO task_status_old")
    sa.Enum(*TASK_STATUSES_BEFORE, name="task_status").create(op.get_bind())
    for table in ("tasks", "notifications"):
        op.execute(f"ALTER TABLE {table} ALTER COLUMN status DROP DEFAULT")
        op.execute(
            f"ALTER TABLE {table} ALTER COLUMN status TYPE task_status "
            "USING status::text::task_status"
        )
    op.execute("ALTER TABLE tasks ALTER COLUMN status SET DEFAULT 'not_started'")
    op.execute("DROP TYPE task_status_old")
