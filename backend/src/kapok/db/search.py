"""Full-text expressions shared by the search queries and their GIN indexes.

Postgres only uses an expression index when the query repeats the expression exactly, so
both are built here, with their constants written into the SQL (an index never matches a
bound parameter). The `simple` configuration has no stemming: German and English words
are matched the same way.
"""

from typing import Any

from sqlalchemy import ColumnElement, func, literal_column


def sql_text(value: str) -> ColumnElement[Any]:
    """A string constant written into the SQL."""
    return literal_column("'" + value.replace("'", "''") + "'")


SIMPLE: ColumnElement[Any] = literal_column("'simple'::regconfig")

# Markdown → the words people see, so markup neither matches nor shows in snippets: a
# mention [@ id="…" label="Anna"] becomes "@Anna", a link [text](url) its text, and the
# formatting characters * ~ ` # > | [ ] \ go away. Postgres regular expressions.
MARKDOWN_TO_PLAIN = (
    (r'\[@ [^\]]*label="([^"]*)"[^\]]*\]', r"@\1"),
    (r"!?\[([^\]]*)\]\([^)]*\)", r"\1"),
    (r"[][*~`#>|\\]+", ""),
)


def plain_text(markdown: Any) -> ColumnElement[Any]:
    text: Any = markdown
    for pattern, replacement in MARKDOWN_TO_PLAIN:
        text = func.regexp_replace(text, sql_text(pattern), sql_text(replacement), sql_text("g"))
    return text


def text_vector(column: Any) -> ColumnElement[Any]:
    return func.to_tsvector(SIMPLE, column)


def task_document(title: Any, description_md: Any) -> ColumnElement[Any]:
    """Title words weigh more than description words when ranking."""
    return func.setweight(text_vector(title), sql_text("A")).op("||")(
        func.setweight(text_vector(plain_text(description_md)), sql_text("B"))
    )


def comment_document(body_md: Any) -> ColumnElement[Any]:
    return text_vector(plain_text(body_md))
