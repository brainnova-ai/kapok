"""Log output: readable text locally, one JSON object per line in production (LOG_FORMAT)."""

import json
import logging
from datetime import UTC, datetime
from typing import Literal, override

type LogFormat = Literal["text", "json"]

# uvicorn configures these itself before it imports the app; in JSON mode they are sent
# through the root handler instead, so every line has the same shape.
UVICORN_LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access")


class JsonFormatter(logging.Formatter):
    """One JSON object per record: timestamp (ISO 8601, UTC), level, logger, message, the
    record's `fields` (`extra={"fields": {...}}`, e.g. a request's duration_ms), and the
    exception (with traceback) or stack when the record carries one."""

    @override
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, object] = {
            "timestamp": datetime.fromtimestamp(record.created, UTC).isoformat(
                timespec="milliseconds"
            ),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        fields: object = getattr(record, "fields", None)
        if isinstance(fields, dict):
            for key, value in fields.items():  # pyright: ignore[reportUnknownVariableType]
                entry.setdefault(str(key), value)  # pyright: ignore[reportUnknownArgumentType]
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        elif record.exc_text:
            entry["exception"] = record.exc_text
        if record.stack_info:
            entry["stack"] = self.formatStack(record.stack_info)
        return json.dumps(entry, ensure_ascii=False)


def configure_logging(
    level: str, log_format: LogFormat, text_format: str = logging.BASIC_FORMAT
) -> None:
    """Text: the standard library's default setup (leaves handlers others installed, such as
    `fastapi dev`'s). JSON: one handler on the root logger that every logger uses."""
    if log_format == "text":
        logging.basicConfig(level=level, format=text_format)
        return

    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level)
    for name in UVICORN_LOGGERS:
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = True
