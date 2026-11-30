from sqlalchemy import DateTime, Uuid

from kapok.db.models import Base


def test_every_datetime_column_has_a_timezone() -> None:
    naive = [
        f"{table.name}.{column.name}"
        for table in Base.metadata.tables.values()
        for column in table.columns
        if isinstance(column.type, DateTime) and not column.type.timezone
    ]
    assert naive == []


def test_every_uuid_column_is_native() -> None:
    non_native = [
        f"{table.name}.{column.name}"
        for table in Base.metadata.tables.values()
        for column in table.columns
        if isinstance(column.type, Uuid) and not column.type.native_uuid
    ]
    assert non_native == []
