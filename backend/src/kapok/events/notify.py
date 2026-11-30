"""Announces every committed change with a Postgres NOTIFY naming the changed table.

The hooks run inside the writing transaction, so Postgres delivers the notification
only if it commits, and sends identical ones (same table) only once per transaction.
"""

from typing import Any

from sqlalchemy import event, func, select
from sqlalchemy.orm import ORMExecuteState, Session, UOWTransaction

CHANNEL = "app_changes"


def _notify(session: Session, tables: set[str]) -> None:
    connection = session.connection()
    for table in sorted(tables):
        connection.execute(select(func.pg_notify(CHANNEL, table)))


def _table_name(obj: Any) -> str | None:
    table = getattr(obj, "__table__", None)
    return getattr(table, "name", None)


def _after_flush(session: Session, _flush_context: UOWTransaction) -> None:
    # Still the pre-flush state here: what was just inserted, changed or deleted.
    changed = [obj for obj in session.dirty if session.is_modified(obj)]
    objects = [*session.new, *changed, *session.deleted]
    _notify(session, {name for obj in objects if (name := _table_name(obj)) is not None})


def _after_bulk_write(state: ORMExecuteState) -> None:
    # Bulk `insert(...)`/`update(...)`/`delete(...)` statements bypass the flush.
    if not (state.is_insert or state.is_update or state.is_delete) or state.bind_mapper is None:
        return
    if (name := _table_name(state.bind_mapper.class_)) is not None:
        _notify(state.session, {name})


def install() -> None:
    """Registers the hooks for every session (once; repeated calls do nothing)."""
    if not event.contains(Session, "after_flush", _after_flush):
        event.listen(Session, "after_flush", _after_flush)
        event.listen(Session, "do_orm_execute", _after_bulk_write)
