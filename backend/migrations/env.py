import logging

from alembic import context
from sqlalchemy import create_engine, pool

from kapok.config import get_settings
from kapok.db.models import Base
from kapok.logs import configure_logging

# JSON when LOG_FORMAT=json, so the migrate container logs like the app.
configure_logging("INFO", get_settings().log_format, "%(levelname)-5.5s [%(name)s] %(message)s")
logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)

target_metadata = Base.metadata

# The full-text indexes (db/search.py) are expressions Postgres stores with added casts,
# so autogenerate can't match them to the models; their migration creates them by hand.
MANUAL_INDEXES = {"ix_tasks_search", "ix_comments_search"}


def include_object(
    _object: object, name: str | None, type_: str, _reflected: bool, _compare_to: object
) -> bool:
    return not (type_ == "index" and name in MANUAL_INDEXES)


def database_url() -> str:
    # Tests pass their own URL via `config.attributes`; otherwise use DATABASE_URL.
    url = context.config.attributes.get("database_url")
    return url if isinstance(url, str) else get_settings().database_url


def run_migrations_offline() -> None:
    context.configure(
        url=database_url(),
        target_metadata=target_metadata,
        include_object=include_object,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    # psycopg supports sync and async, so migrations run sync on the same URL.
    engine = create_engine(database_url(), poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_object=include_object,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
