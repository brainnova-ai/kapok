"""The notifications migration moves the old comment mentions, with real rows: down to the
migration before it, add a comment with a read and an unread mention, and up again."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, text

NOTIFICATIONS = "6dd86dbc1dcd"
BACKEND_DIR = Path(__file__).parent.parent


def test_mentions_move_into_notifications(test_database_url: str) -> None:
    config = Config(toml_file=str(BACKEND_DIR / "pyproject.toml"))
    config.attributes["database_url"] = test_database_url
    before = ScriptDirectory.from_config(config).get_revision(NOTIFICATIONS).down_revision
    assert isinstance(before, str)
    engine = create_engine(test_database_url)
    command.downgrade(config, before)
    try:
        with engine.begin() as connection:
            run = connection.execute
            anna = run(
                text("INSERT INTO users (email, name) VALUES ('a@x.de', 'Anna') RETURNING id")
            ).scalar_one()
            ben = run(
                text("INSERT INTO users (email, name) VALUES ('b@x.de', 'Ben') RETURNING id")
            ).scalar_one()
            customer = run(
                text("INSERT INTO customers (name) VALUES ('ACME') RETURNING id")
            ).scalar_one()
            project = run(
                text(
                    "INSERT INTO projects (customer_id, name, key, color)"
                    " VALUES (:c, 'Website', 'WEB', 'teal') RETURNING id"
                ),
                {"c": customer},
            ).scalar_one()
            comment = run(
                text(
                    "INSERT INTO comments (project_id, author_id, body_md)"
                    " VALUES (:p, :a, 'Hi') RETURNING id"
                ),
                {"p": project, "a": anna},
            ).scalar_one()
            run(
                text(
                    "INSERT INTO comment_mentions (comment_id, user_id, read_at)"
                    " VALUES (:c, :a, now()), (:c, :b, NULL)"
                ),
                {"c": comment, "a": anna, "b": ben},
            )

        command.upgrade(config, NOTIFICATIONS)

        with engine.begin() as connection:
            rows = connection.execute(
                text(
                    "SELECT user_id, kind, actor_id, project_id, comment_id, read_at IS NOT NULL"
                    " FROM notifications ORDER BY read_at IS NULL"
                )
            ).all()
            assert [tuple(row) for row in rows] == [
                (anna, "mention", anna, project, comment, True),
                (ben, "mention", anna, project, comment, False),
            ]
            for table in ("notifications", "comments", "projects", "customers", "users"):
                connection.execute(text(f"DELETE FROM {table}"))
    finally:
        command.upgrade(config, "head")
        engine.dispose()


BUDGET_AND_PLAN = "3e0cd17aba58"
KINDS_BEFORE = ["mention", "assigned", "status", "comment", "due_soon", "overdue"]


def test_budget_and_plan_kinds_go_down_and_up(test_database_url: str) -> None:
    """The kinds' type is rebuilt both ways: going down drops the new kinds' notifications
    and settings, going up brings the kinds back, and the reminders' indexes survive."""
    config = Config(toml_file=str(BACKEND_DIR / "pyproject.toml"))
    config.attributes["database_url"] = test_database_url
    before = ScriptDirectory.from_config(config).get_revision(BUDGET_AND_PLAN).down_revision
    assert isinstance(before, str)
    engine = create_engine(test_database_url)

    def kinds() -> list[str]:
        with engine.connect() as connection:
            return list(
                connection.execute(
                    text("SELECT unnest(enum_range(NULL::notification_kind))::text")
                ).scalars()
            )

    def indexes() -> set[str]:
        with engine.connect() as connection:
            rows = connection.execute(
                text("SELECT indexname FROM pg_indexes WHERE tablename = 'notifications'")
            )
            return {name for name in rows.scalars() if name.startswith("uq_")}

    try:
        with engine.begin() as connection:
            run = connection.execute
            anna = run(
                text(
                    "INSERT INTO users (email, name, notifications_off) VALUES"
                    " ('a@x.de', 'Anna', '{budget,overdue,plan_conflicts}') RETURNING id"
                )
            ).scalar_one()
            customer = run(
                text("INSERT INTO customers (name) VALUES ('ACME') RETURNING id")
            ).scalar_one()
            project = run(
                text(
                    "INSERT INTO projects (customer_id, name, key, color)"
                    " VALUES (:c, 'Website', 'WEB', 'teal') RETURNING id"
                ),
                {"c": customer},
            ).scalar_one()
            run(
                text(
                    "INSERT INTO notifications (user_id, kind, project_id, threshold, period)"
                    " VALUES (:a, 'mention', :p, NULL, NULL), (:a, 'budget', :p, 80, NULL),"
                    " (:a, 'plan_conflicts', NULL, NULL, '2026-10-26')"
                ),
                {"a": anna, "p": project},
            )

        command.downgrade(config, before)
        assert kinds() == KINDS_BEFORE
        with engine.connect() as connection:
            assert connection.execute(text("SELECT kind::text FROM notifications")).all() == [
                ("mention",)
            ]
            off = connection.execute(text("SELECT notifications_off::text[] FROM users"))
            assert off.scalar_one() == ["overdue"]
        assert indexes() == {
            "uq_notifications_due_soon",
            "uq_notifications_overdue",
            "uq_notifications_user_id_comment_id_kind",
        }

        command.upgrade(config, BUDGET_AND_PLAN)
        assert kinds() == [*KINDS_BEFORE, "budget", "plan_conflicts"]
        assert indexes() == {
            "uq_notifications_budget",
            "uq_notifications_due_soon",
            "uq_notifications_overdue",
            "uq_notifications_plan_conflicts",
            "uq_notifications_user_id_comment_id_kind",
        }
        with engine.begin() as connection:
            for table in ("notifications", "projects", "customers", "users"):
                connection.execute(text(f"DELETE FROM {table}"))
    finally:
        command.upgrade(config, "head")
        engine.dispose()
