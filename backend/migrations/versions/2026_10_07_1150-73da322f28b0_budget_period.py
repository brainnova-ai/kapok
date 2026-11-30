"""budget period

Revision ID: 73da322f28b0
Revises: 761678da9736
Create Date: 2026-10-07 11:50:41.283514+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "73da322f28b0"
down_revision: str | Sequence[str] | None = "761678da9736"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

budget_period = sa.Enum("total", "monthly", name="budget_period")


def upgrade() -> None:
    """Upgrade schema."""
    budget_period.create(op.get_bind())
    # Existing budgets stay what they were: one budget for the whole project.
    op.add_column(
        "projects",
        sa.Column("budget_period", budget_period, server_default="total", nullable=False),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("projects", "budget_period")
    budget_period.drop(op.get_bind())
