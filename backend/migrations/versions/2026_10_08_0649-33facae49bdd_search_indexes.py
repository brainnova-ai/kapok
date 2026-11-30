"""search indexes

Revision ID: 33facae49bdd
Revises: 73da322f28b0
Create Date: 2026-10-08 06:49:45.393117+00:00

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "33facae49bdd"
down_revision: str | Sequence[str] | None = "73da322f28b0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Written by hand: autogenerate doesn't see expression indexes. The expressions must stay
# exactly those of kapok/db/search.py, or Postgres won't use the indexes
# (tests/test_search_api.py checks that it does).


def plain_text(markdown: str) -> str:
    return (
        "regexp_replace(regexp_replace(regexp_replace("
        f"{markdown}, "
        r"""'\[@ [^\]]*label="([^"]*)"[^\]]*\]', '@\1', 'g'), """
        r"""'!?\[([^\]]*)\]\([^)]*\)', '\1', 'g'), """
        r"""'[][*~`#>|\\]+', '', 'g')"""
    )


TASKS = (
    "setweight(to_tsvector('simple'::regconfig, title), 'A') "
    f"|| setweight(to_tsvector('simple'::regconfig, {plain_text('description_md')}), 'B')"
)
COMMENTS = f"to_tsvector('simple'::regconfig, {plain_text('body_md')})"


def upgrade() -> None:
    """Upgrade schema."""
    op.execute(f"CREATE INDEX ix_tasks_search ON tasks USING gin (({TASKS}))")
    op.execute(f"CREATE INDEX ix_comments_search ON comments USING gin (({COMMENTS}))")


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_comments_search", table_name="comments")
    op.drop_index("ix_tasks_search", table_name="tasks")
