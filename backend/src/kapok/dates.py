"""Days as the team sees them: in the configured time zone, not the server's (UTC)."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from kapok.config import get_settings


def local_date(moment: datetime) -> date:
    return moment.astimezone(ZoneInfo(get_settings().time_zone)).date()


def local_midnight(day: date) -> datetime:
    """The start of that day in the team's time zone."""
    return datetime.combine(day, time(), ZoneInfo(get_settings().time_zone))


def local_today() -> date:
    return local_date(datetime.now(UTC))


def month_bounds(day: date) -> tuple[date, date]:
    """The first day of the day's month and of the month after (end exclusive)."""
    start = day.replace(day=1)
    return start, (start + timedelta(days=32)).replace(day=1)


def days_between(start: date, end: date) -> list[date]:
    """Every day from `start` to `end`, both included; none when `end` is earlier."""
    return [start + timedelta(days=offset) for offset in range((end - start).days + 1)]
