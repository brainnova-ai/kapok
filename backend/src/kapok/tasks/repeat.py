"""Dates of repeating tasks. A series is a chain of ordinary tasks, one per week or
month. Each task is for a period (`Task.repeat_period`: its Monday, or the 1st), is due at
the period's end (Sunday, or the month's last day) and has the period at the end of its
name. The next task appears when the next period starts; periods that pass without one
(downtime, an archived task, project or customer) are skipped, not caught up."""

import calendar
import re
from datetime import date, timedelta
from enum import StrEnum


class TaskRepeat(StrEnum):
    WEEKLY = "weekly"
    MONTHLY = "monthly"


def period_start(day: date, repeat: TaskRepeat) -> date:
    """The Monday of the day's week, or the 1st of its month."""
    if repeat == TaskRepeat.WEEKLY:
        return day - timedelta(days=day.weekday())
    return day.replace(day=1)


def period_end(day: date, repeat: TaskRepeat) -> date:
    """The Sunday of the day's week, or the last day of its month: a task's due date."""
    if repeat == TaskRepeat.WEEKLY:
        return day + timedelta(days=6 - day.weekday())
    return day.replace(day=calendar.monthrange(day.year, day.month)[1])


def next_period(day: date, repeat: TaskRepeat) -> date:
    """The start of the week or month after the day's."""
    return period_end(day, repeat) + timedelta(days=1)


def next_task_period(period: date, repeat: TaskRepeat, today: date) -> date:
    """When the series' next task appears, after the task for `period`: the next period,
    or today's if that's later (periods that are over are skipped, not caught up)."""
    return max(next_period(period, repeat), period_start(today, repeat))


# German month names, cut to three letters: the period in a monthly task's name. Like
# all dates, period labels use de-DE whatever the UI language (CLAUDE.md, Rules: Formatting).
MONTHS = ("Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez")
# A period at the end of a name, as period_label writes it.
PERIOD_SUFFIX = re.compile(r" \((KW \d{2}|[A-ZÄÖÜ][a-zäöü]{2}\. \d{2})\)$")


def period_label(day: date, repeat: TaskRepeat) -> str:
    """The day's period: the calendar week ("KW 42") or the month ("Okt. 26")."""
    if repeat == TaskRepeat.WEEKLY:
        return f"KW {day.isocalendar().week:02d}"
    return f"{MONTHS[day.month - 1]}. {day.year % 100:02d}"


def with_period(title: str, day: date, repeat: TaskRepeat, max_length: int) -> str:
    """The title with the day's period at the end, replacing an earlier one ("Report
    (KW 42)"), shortened to at most `max_length` characters."""
    suffix = f" ({period_label(day, repeat)})"
    base = PERIOD_SUFFIX.sub("", title)
    return base[: max_length - len(suffix)] + suffix
