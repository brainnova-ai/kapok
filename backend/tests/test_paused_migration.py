"""The paused migration turns waiting tasks into paused ones, with real rows: down to the
migration before it, add waiting tasks and a saved view, and up again."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, text

PAUSED = "8c41d2e6a9f3"
BACKEND_DIR = Path(__file__).parent.parent


def test_waiting_tasks_become_paused(test_database_url: str) -> None:
    config = Config(toml_file=str(BACKEND_DIR / "pyproject.toml"))
    config.attributes["database_url"] = test_database_url
    before = ScriptDirectory.from_config(config).get_revision(PAUSED).down_revision
    assert isinstance(before, str)
    engine = create_engine(test_database_url)
    command.downgrade(config, before)
    try:
        with engine.begin() as connection:
            run = connection.execute
            anna = run(
                text("INSERT INTO users (email, name) VALUES ('a@x.de', 'Anna') RETURNING id")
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

            def task(
                number: int,
                status: str,
                waiting: bool,
                note: str = "",
                follow_up: str | None = None,
            ) -> object:
                return run(
                    text(
                        "INSERT INTO tasks (project_id, number, title, status, position,"
                        " created_by_id, waiting_since, waiting_note, follow_up_on)"
                        " VALUES (:p, :n, 'T', :s, :n, :a,"
                        " CASE WHEN :w THEN now() END, :note, :f) RETURNING id"
                    ),
                    {
                        "p": project,
                        "n": number,
                        "s": status,
                        "a": anna,
                        "w": waiting,
                        "note": note,
                        "f": follow_up,
                    },
                ).scalar_one()

            noted = task(1, "in_progress", True, "API key", "2026-10-12")
            plain = task(2, "not_started", True)
            working = task(3, "in_progress", False)
            run(
                text(
                    "INSERT INTO saved_views (user_id, page, name, filters) VALUES"
                    " (:a, 'my_work', 'Waiting', '{\"waiting\": true}'),"
                    " (:a, 'my_work', 'Open waiting', '{\"waiting\": true, \"status\": \"open\"}')"
                ),
                {"a": anna},
            )

        command.upgrade(config, PAUSED)

        with engine.begin() as connection:
            run = connection.execute
            statuses = dict(run(text("SELECT id, status FROM tasks")).all())
            assert statuses == {noted: "paused", plain: "paused", working: "in_progress"}
            comments = run(text("SELECT task_id, author_id, body_md FROM comments")).all()
            assert [tuple(row) for row in comments] == [
                (
                    noted,
                    anna,
                    "Notiz aus „Wartet auf Kunde/Interne Klärung“: API key"
                    " (Wiedervorlage: 12.10.2026)",
                )
            ]
            filters = dict(run(text("SELECT name, filters FROM saved_views")).all())
            assert filters == {"Waiting": {"status": "paused"}, "Open waiting": {"status": "open"}}
            for table in ("saved_views", "comments", "tasks", "projects", "customers", "users"):
                run(text(f"DELETE FROM {table}"))
    finally:
        command.upgrade(config, "head")
        engine.dispose()
