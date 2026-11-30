"""project colors

Revision ID: 691f7b604516
Revises: 88d55e6325f4
Create Date: 2026-09-26 17:06:48.888689+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "691f7b604516"
down_revision: str | Sequence[str] | None = "88d55e6325f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


COLORS = ("teal", "orange", "mint", "blue", "berry", "violet")
project_color = sa.Enum(*COLORS, name="project_color")


def upgrade() -> None:
    """Upgrade schema."""
    project_color.create(op.get_bind())
    op.add_column("projects", sa.Column("color", project_color, nullable=True))
    # Existing projects take the palette in turn, oldest first (ids are UUIDv7).
    op.execute(
        sa.text(
            """
            UPDATE projects
            SET color = (CAST(:colors AS text[]))[numbered.position % :count + 1]::project_color
            FROM (SELECT id, row_number() OVER (ORDER BY id) - 1 AS position FROM projects)
                AS numbered
            WHERE projects.id = numbered.id
            """
        ).bindparams(colors=list(COLORS), count=len(COLORS))
    )
    op.alter_column("projects", "color", nullable=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("projects", "color")
    project_color.drop(op.get_bind())
