"""The migrations that make a parent's estimate cover its subtasks, put theirs on top again
and cover them again keep every total, with real rows: down to the migration before the
first, add families, and up again."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, text

COVER_SUBTASKS = "b7e4c2a91d05"
ON_TOP_AGAIN = "175715ba93a8"
COVER_AGAIN = "723fa1817862"
BACKEND_DIR = Path(__file__).parent.parent


def test_parents_take_in_the_subtasks_of_their_archive_state(test_database_url: str) -> None:
    config = Config(toml_file=str(BACKEND_DIR / "pyproject.toml"))
    config.attributes["database_url"] = test_database_url
    before = ScriptDirectory.from_config(config).get_revision(COVER_SUBTASKS).down_revision
    assert isinstance(before, str)
    engine = create_engine(test_database_url)
    command.downgrade(config, before)
    try:
        with engine.begin() as connection:
            run = connection.execute
            user = run(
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
            number = iter(range(1, 100))

            def add(
                title: str,
                minutes: int | None,
                parent: object = None,
                archived_at: str | None = None,
            ) -> object:
                return run(
                    text(
                        "INSERT INTO tasks (project_id, parent_id, number, title, position,"
                        " estimate_minutes, created_by_id, archived_at)"
                        " VALUES (:p, :parent, :n, :t, 1, :m, :u, :a) RETURNING id"
                    ),
                    {
                        "p": project,
                        "parent": parent,
                        "n": next(number),
                        "t": title,
                        "m": minutes,
                        "u": user,
                        "a": archived_at,
                    },
                ).scalar_one()

            # Active: its active subtasks count, not one archived on its own.
            active = add("Active", 60)
            add("A1", 30, active)
            add("A2", None, active)
            add("A3", 45, active, "2026-10-01T10:00:00Z")
            # Archived: the subtasks archived with it count (they come back with it).
            archived = add("Archived", 120, None, "2026-10-02T10:00:00Z")
            add("B1", 60, archived, "2026-10-02T10:00:00Z")
            add("B2", 15, archived, "2026-10-01T10:00:00Z")
            # Without its own estimate it stays without.
            loose = add("Loose", None)
            add("C1", 90, loose)

        def estimates() -> dict[str, int | None]:
            with engine.connect() as connection:
                rows = connection.execute(text("SELECT title, estimate_minutes FROM tasks"))
                return {row[0]: row[1] for row in rows}

        command.upgrade(config, COVER_SUBTASKS)
        upgraded = estimates()
        assert (upgraded["Active"], upgraded["Archived"], upgraded["Loose"]) == (90, 180, None)

        # Subtasks over their parent (imported that way): its own goes to 0, not below.
        with engine.begin() as connection:
            connection.execute(
                text("UPDATE tasks SET estimate_minutes = 20 WHERE title = 'Active'")
            )
        command.upgrade(config, ON_TOP_AGAIN)
        on_top = estimates()
        assert (on_top["Active"], on_top["Archived"], on_top["Loose"]) == (0, 120, None)
        assert (on_top["A1"], on_top["B1"], on_top["C1"]) == (30, 60, 90)

        # Covered again: the parent set to 0 covers exactly its subtasks.
        command.upgrade(config, COVER_AGAIN)
        again = estimates()
        assert (again["Active"], again["Archived"], again["Loose"]) == (30, 180, None)
        assert (again["A1"], again["B1"], again["C1"]) == (30, 60, 90)

        command.downgrade(config, ON_TOP_AGAIN)
        back = estimates()
        assert (back["Active"], back["Archived"], back["Loose"]) == (0, 120, None)

        command.downgrade(config, COVER_SUBTASKS)
        covered = estimates()
        assert (covered["Active"], covered["Archived"], covered["Loose"]) == (30, 180, None)

        command.downgrade(config, before)
        downgraded = estimates()
        assert (downgraded["Active"], downgraded["Archived"], downgraded["Loose"]) == (
            0,
            120,
            None,
        )
        with engine.begin() as connection:
            connection.execute(text("UPDATE tasks SET parent_id = NULL"))
            for table in ("tasks", "projects", "customers", "users"):
                connection.execute(text(f"DELETE FROM {table}"))
    finally:
        command.upgrade(config, "head")
        engine.dispose()
