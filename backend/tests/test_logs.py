import json
import logging
import sys
from collections.abc import Iterator

import pytest

from kapok.logs import UVICORN_LOGGERS, JsonFormatter, configure_logging


def make_record(**kwargs: object) -> logging.LogRecord:
    record = logging.LogRecord(
        name="kapok.test",
        level=logging.WARNING,
        pathname=__file__,
        lineno=1,
        msg="%d tasks für %s",
        args=(3, "Anna"),
        exc_info=None,
    )
    record.created = 1_798_000_000.25
    for key, value in kwargs.items():
        setattr(record, key, value)
    return record


def test_json_formatter_writes_one_object_per_line() -> None:
    line = JsonFormatter().format(make_record())

    assert "\n" not in line
    assert json.loads(line) == {
        "timestamp": "2026-12-23T04:26:40.250+00:00",
        "level": "WARNING",
        "logger": "kapok.test",
        "message": "3 tasks für Anna",
    }


def test_json_formatter_adds_the_records_fields() -> None:
    record = make_record(fields={"duration_ms": 612, "message": "not this one"})

    entry = json.loads(JsonFormatter().format(record))

    assert entry["duration_ms"] == 612
    assert entry["message"] == "3 tasks für Anna"  # fields don't replace the basics


def test_json_formatter_includes_the_exception() -> None:
    try:
        raise ValueError("boom")
    except ValueError:
        record = make_record(exc_info=sys.exc_info())

    entry = json.loads(JsonFormatter().format(record))

    assert entry["message"] == "3 tasks für Anna"
    assert entry["exception"].startswith("Traceback")
    assert entry["exception"].endswith("ValueError: boom")


@pytest.fixture
def restore_logging() -> Iterator[None]:
    """configure_logging changes global loggers; put them back for the other tests."""
    names = [None, *UVICORN_LOGGERS]
    saved = [
        (logger, logger.handlers[:], logger.level, logger.propagate)
        for logger in (logging.getLogger(name) for name in names)
    ]
    yield
    for logger, handlers, level, propagate in saved:
        logger.handlers = handlers
        logger.setLevel(level)
        logger.propagate = propagate


@pytest.mark.usefixtures("restore_logging")
def test_json_logging_sends_uvicorn_through_the_root_handler() -> None:
    logging.getLogger("uvicorn.access").addHandler(logging.NullHandler())
    logging.getLogger("uvicorn.access").propagate = False

    configure_logging("INFO", "json")

    root = logging.getLogger()
    assert len(root.handlers) == 1
    assert isinstance(root.handlers[0].formatter, JsonFormatter)
    for name in UVICORN_LOGGERS:
        logger = logging.getLogger(name)
        assert logger.handlers == []
        assert logger.propagate
