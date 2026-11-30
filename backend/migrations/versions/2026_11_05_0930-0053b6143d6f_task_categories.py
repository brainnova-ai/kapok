"""task categories

Revision ID: 0053b6143d6f
Revises: e5639f55ecbf
Create Date: 2026-11-05 09:30:11.444494+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# activity_kind before this migration (its downgrade rebuilds the type with these).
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
    "estimate",
    "waiting",
    "follow_up",
    "assignees",
    "blockers",
    "repeat",
)

# revision identifiers, used by Alembic.
revision: str = "0053b6143d6f"
down_revision: str | Sequence[str] | None = "e5639f55ecbf"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "categories",
        sa.Column("id", sa.Uuid(), server_default=sa.text("uuidv7()"), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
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
        sa.PrimaryKeyConstraint("id", name=op.f("pk_categories")),
    )
    op.create_index(
        "uq_categories_name_lower", "categories", [sa.literal_column("lower(name)")], unique=True
    )
    op.add_column("tasks", sa.Column("category_id", sa.Uuid(), nullable=True))
    op.create_index(op.f("ix_tasks_category_id"), "tasks", ["category_id"], unique=False)
    op.create_foreign_key(
        op.f("fk_tasks_category_id_categories"), "tasks", "categories", ["category_id"], ["id"]
    )
    # Autogenerate doesn't see new enum values.
    op.execute("ALTER TYPE activity_kind ADD VALUE 'category' AFTER 'billable'")


def downgrade() -> None:
    """Downgrade schema."""
    # As text: also where the type doesn't have the value (yet).
    op.execute("DELETE FROM activity_events WHERE kind::text = 'category'")
    op.execute("ALTER TYPE activity_kind RENAME TO activity_kind_old")
    sa.Enum(*ACTIVITY_KINDS_BEFORE, name="activity_kind").create(op.get_bind())
    op.execute(
        "ALTER TABLE activity_events ALTER COLUMN kind TYPE activity_kind "
        "USING kind::text::activity_kind"
    )
    op.execute("DROP TYPE activity_kind_old")
    op.drop_constraint(op.f("fk_tasks_category_id_categories"), "tasks", type_="foreignkey")
    op.drop_index(op.f("ix_tasks_category_id"), table_name="tasks")
    op.drop_column("tasks", "category_id")
    op.drop_index("uq_categories_name_lower", table_name="categories")
    op.drop_table("categories")
