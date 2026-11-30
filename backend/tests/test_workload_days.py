"""The day plan on plain data: no database, no app."""

import uuid
from collections.abc import Iterable, Sequence
from dataclasses import replace
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from kapok.google_calendar.events import minutes_per_day
from kapok.tasks.repeat import TaskRepeat
from kapok.workload.days import DayWork, day_plan
from kapok.workload.engine import (
    Assignee,
    Capacity,
    Horizon,
    PlanTask,
    Reservation,
    WorkloadFlag,
)

TODAY = date(2026, 10, 14)  # a Wednesday in KW 42
THU, FRI = date(2026, 10, 15), date(2026, 10, 16)
MON, TUE = date(2026, 10, 19), date(2026, 10, 20)
UNTIL = date(2026, 10, 30)
HORIZON = Horizon(first=TODAY, last=UNTIL, today=TODAY, until=UNTIL)
ANNA, BEN = uuid.uuid7(), uuid.uuid7()
ACME = uuid.uuid7()
BERLIN = ZoneInfo("Europe/Berlin")


def workdays(minutes: int = 480, **changed: int) -> dict[date, int]:
    """Monday to Friday `minutes` a day from today to the end of the horizon; `changed`
    days (as `d2026_10_15=0`) get other minutes."""
    days: dict[date, int] = {}
    day = TODAY
    while day <= UNTIL:
        days[day] = minutes if day.weekday() < 5 else 0
        day += timedelta(days=1)
    for name, value in changed.items():
        days[date(*map(int, name[1:].split("_")))] = value
    return days


def task(
    estimate: int | None = 480, *, assignees: Iterable[uuid.UUID] = (ANNA,), **changes: Any
) -> PlanTask:
    planned = PlanTask(
        id=uuid.uuid7(),
        project_id=ACME,
        estimate_minutes=estimate,
        logged_minutes=0,
        start_date=None,
        due_date=None,
        assignees=tuple(Assignee(person, active=True) for person in assignees),
    )
    return replace(planned, **changes)


def run(
    tasks: Iterable[PlanTask],
    capacity: Capacity | None = None,
    reservations: Sequence[Reservation] = (),
) -> list[DayWork]:
    return day_plan(
        tasks, {ANNA: workdays()} if capacity is None else capacity, reservations, HORIZON
    )


def days(work: Iterable[DayWork]) -> list[tuple[uuid.UUID, date, int, bool, bool]]:
    """Task, day, minutes, continued, continues."""
    return [(i.task_id, i.day, i.minutes, i.continued, i.continues) for i in work]


def test_days_fill_up_one_task_after_the_other_earliest_due_first() -> None:
    later = task(900, due_date=FRI)
    sooner = task(600, due_date=THU)
    assert days(run([later, sooner])) == [
        (sooner.id, TODAY, 480, False, True),
        (sooner.id, THU, 120, True, False),
        (later.id, THU, 360, False, True),
        (later.id, FRI, 480, True, True),
        (later.id, MON, 60, True, False),
    ]


def test_holidays_absences_and_start_dates_leave_days_free() -> None:
    friday = task(120, start_date=FRI, due_date=FRI)
    work = task(600, due_date=TUE)
    result = run([friday, work], {ANNA: workdays(d2026_10_15=0)})
    assert days(result) == [
        (work.id, TODAY, 480, False, True),
        (friday.id, FRI, 120, False, False),
        (work.id, FRI, 120, True, False),
    ]


def test_overdue_work_comes_first_and_is_flagged() -> None:
    late = task(60, due_date=date(2026, 10, 1))
    [item, _] = run([task(60, due_date=THU), late])
    assert (item.task_id, item.flags) == (late.id, frozenset({WorkloadFlag.OVERDUE}))


def test_what_isnt_done_by_the_end_goes_on() -> None:
    huge = task(480 * 20, due_date=UNTIL)
    work = run([huge])
    assert work[-1].day == UNTIL
    assert work[-1].continues


def test_only_what_someone_can_plan_for_themselves() -> None:
    mine = task(60, due_date=THU)
    undated = task(60)
    nobodys = task(60, assignees=(), due_date=THU)
    paused = task(60, due_date=THU, paused=True)
    blocked = task(60, due_date=THU, blocked=True)
    unestimated = task(None, due_date=THU)
    result = run([mine, undated, nobodys, paused, blocked, unestimated])
    assert days(result) == [(mine.id, TODAY, 60, False, False)]


def test_several_assignees_split_it_and_each_plans_their_part() -> None:
    shared = task(600, assignees=(ANNA, BEN), due_date=FRI)
    result = run([shared], {ANNA: workdays(), BEN: workdays(240)})
    assert [(i.person_id, i.day, i.minutes) for i in result] == sorted(
        [(ANNA, TODAY, 300), (BEN, TODAY, 240), (BEN, THU, 60)], key=lambda row: row[0]
    )


def test_a_persons_reservation_takes_its_time_first() -> None:
    reserved = Reservation(
        project_id=uuid.uuid7(),
        user_id=ANNA,
        minutes_per_week=600,
        starts_on=TODAY,
        ends_on=UNTIL,
    )
    work = task(480, due_date=FRI)
    # This week's part from Wednesday on (3 of 5 workdays: 360 minutes) is reserved in
    # proportion to the free days: 120 of each.
    result = run([work], reservations=[reserved])
    assert [(i.day, i.minutes) for i in result] == [(TODAY, 360), (THU, 120)]


def test_projected_repeats_take_their_time() -> None:
    series = task(
        120,
        open=False,
        due_date=date(2026, 10, 9),
        repeat=TaskRepeat.WEEKLY,
        repeat_period=date(2026, 10, 5),
    )
    # This week's task isn't there yet: it's projected too, and planned from today.
    result = run([series])
    projected = frozenset({WorkloadFlag.PROJECTED_REPEAT})
    assert [(i.day, i.minutes, i.flags) for i in result] == [
        (TODAY, 120, projected),
        (MON, 120, projected),
        (date(2026, 10, 26), 120, projected),
    ]


def at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=BERLIN)


def test_appointment_minutes_count_overlaps_once_and_today_only_whats_ahead() -> None:
    spans = [
        (at(TODAY, 9), at(TODAY, 10)),  # over by now
        (at(TODAY, 14), at(TODAY, 15)),
        (at(THU, 9), at(THU, 10, 30)),
        (at(THU, 10), at(THU, 11)),  # overlaps the one before
        (at(FRI, 23), at(MON, 1)),  # over the weekend
    ]
    assert minutes_per_day(spans, TODAY, MON, at(TODAY, 12), BERLIN) == {
        TODAY: 60,
        THU: 120,
        FRI: 60,
        date(2026, 10, 17): 1440,
        date(2026, 10, 18): 1440,
        MON: 60,
    }
