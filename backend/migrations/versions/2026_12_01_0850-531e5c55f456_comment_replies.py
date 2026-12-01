"""comment replies

Revision ID: 531e5c55f456
Revises: 8c41d2e6a9f3
Create Date: 2026-12-01 08:50:06.867729+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "531e5c55f456"
down_revision: str | Sequence[str] | None = "8c41d2e6a9f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("comments", sa.Column("reply_to_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_comments_reply_to_id_comments"), "comments", "comments", ["reply_to_id"], ["id"]
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f("fk_comments_reply_to_id_comments"), "comments", type_="foreignkey")
    op.drop_column("comments", "reply_to_id")
