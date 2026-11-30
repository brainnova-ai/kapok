"""The planning engine on plain data: no database, no app."""

import uuid
from collections.abc import Iterable
from dataclasses import replace
from datetime import date, timedelta
from fractions import Fraction
from typing import Any

from kapok.tasks.repeat import TaskRepeat
from kapok.workload.engine import (
    Assignee,
    Capacity,
    Horizon,
    PlanTask,
    Reservation,
    Segment,
    Share,
    Unit,
    WorkloadFlag,
    WorkloadSource,
    capacity_segments,
    plan,
    round_parts,
    split_evenly,
    spread,
    task_shares,
    task_units,
)

TODAY = date(2026, 10, 14)  # a Wednesday in KW 42
MONDAY = date(2026, 10, 12)
# Eight weeks: KW 42 to KW 49 (Sunday, 6 December).
HORIZON = Horizon(first=MONDAY, last=date(2026, 12, 6), today=TODAY, until=date(2027, 3, 31))
ANNA, BEN, CARLA = uuid.uuid7(), uuid.uuid7(), uuid.uuid7()
ACME, WEB = uuid.uuid7(), uuid.uuid7()

OVERDUE = WorkloadFlag.OVERDUE
NO_CAPACITY = WorkloadFlag.NO_CAPACITY
UNASSIGNED = WorkloadFlag.UNASSIGNED
PROJECTED = WorkloadFlag.PROJECTED_REPEAT


def week(day: date, month: date | None = None) -> Segment:
    """The segment of the week starting `day` (a Monday), in its month or `month`."""
    return Segment(week=day, month=month or day.replace(day=1))


def workdays(minutes: int = 480, **changed: int) -> dict[date, int]:
    """Monday to Friday `minutes` a day from today to the end of the capacity; `changed`
    days (as `d2026_10_15=0`) get other minutes."""
    days: dict[date, int] = {}
    day = TODAY
    while day <= HORIZON.until:
        days[day] = minutes if day.weekday() < 5 else 0
        day += timedelta(days=1)
    for name, value in changed.items():
        days[date(*map(int, name[1:].split("_")))] = value
    return days


def task(
    estimate: int | None = 600,
    *,
    assignees: Iterable[uuid.UUID] = (ANNA,),
    project: uuid.UUID = ACME,
    **changes: Any,
) -> PlanTask:
    planned = PlanTask(
        id=uuid.uuid7(),
        project_id=project,
        estimate_minutes=estimate,
        logged_minutes=0,
        start_date=None,
        due_date=None,
        assignees=tuple(Assignee(person, active=True) for person in assignees),
    )
    return replace(planned, **changes)


def units_of(
    tasks: Iterable[PlanTask], capacity: Capacity | None = None, horizon: Horizon = HORIZON
) -> list[Unit]:
    return task_units(
        task_shares(tasks, horizon),
        {ANNA: workdays(), BEN: workdays()} if capacity is None else capacity,
        horizon,
    )


def by_segment(units: Iterable[Unit]) -> dict[Segment | None, int]:
    totals: dict[Segment | None, int] = {}
    for unit in units:
        totals[unit.segment] = totals.get(unit.segment, 0) + unit.minutes
    return totals


def share(minutes: int, start: date | None, due: date) -> Share:
    return Share(uuid.uuid7(), ACME, ANNA, minutes, start, due)


# --- spreading ------------------------------------------------------------------------


def test_spread_follows_the_capacity_so_holidays_get_nothing() -> None:
    days, flags = spread(share(600, TODAY, date(2026, 10, 16)), workdays(d2026_10_15=0), HORIZON)
    assert (days, flags) == ({TODAY: 300, date(2026, 10, 16): 300}, frozenset())


def test_spread_gives_a_partial_absence_its_share() -> None:
    days, _ = spread(share(600, None, date(2026, 10, 16)), workdays(d2026_10_15=240), HORIZON)
    assert days == {TODAY: 240, date(2026, 10, 15): 120, date(2026, 10, 16): 240}


def test_spread_starts_at_the_start_date_and_skips_the_weekend() -> None:
    days, _ = spread(share(480, date(2026, 10, 16), date(2026, 10, 19)), workdays(), HORIZON)
    assert days == {date(2026, 10, 16): 240, date(2026, 10, 19): 240}


def test_overdue_work_lands_on_today() -> None:
    days, flags = spread(share(300, None, date(2026, 10, 9)), workdays(), HORIZON)
    assert (days, flags) == ({TODAY: 300}, frozenset({OVERDUE}))


def test_without_capacity_in_the_window_it_lands_on_the_due_date() -> None:
    holiday = workdays(**{f"d2026_10_{day}": 0 for day in range(19, 24)})
    days, flags = spread(share(300, date(2026, 10, 19), date(2026, 10, 23)), holiday, HORIZON)
    assert (days, flags) == ({date(2026, 10, 23): 300}, frozenset({NO_CAPACITY}))


def test_days_past_the_known_capacity_count_as_an_average_day() -> None:
    # Known: 169 days from today to 31 March; due 183 days after it. Only the known days'
    # part is spread (169 of 352 days' worth), the rest lies past every horizon.
    days, flags = spread(share(3520, None, date(2027, 9, 30)), workdays(), HORIZON)
    assert (sum(days.values()), max(days), flags) == (1690, HORIZON.until, frozenset())
    # Whatever the capacity: an average day is the person's own.
    halves = {day: minutes // 2 for day, minutes in workdays().items()}
    days, _ = spread(share(3520, None, date(2027, 9, 30)), halves, HORIZON)
    assert sum(days.values()) == 1690
    # Due within the known capacity: all of it.
    days, _ = spread(share(3520, None, HORIZON.until), workdays(), HORIZON)
    assert sum(days.values()) == 3520


def test_whole_minutes_add_up() -> None:
    assert round_parts({"a": Fraction(200, 3), "b": Fraction(100, 3)}) == {"a": 67, "b": 33}
    assert round_parts({"a": Fraction(1, 3), "b": Fraction(1, 3), "c": Fraction(1, 3)}) == {
        "a": 1,
        "b": 0,
        "c": 0,
    }
    assert split_evenly(100, 3) == [34, 33, 33]


# --- units ----------------------------------------------------------------------------


def test_remaining_work_is_the_own_estimate_minus_the_own_logged_time() -> None:
    units = units_of(
        [
            task(600, logged_minutes=200, due_date=date(2026, 10, 16)),
            task(300, logged_minutes=400, due_date=date(2026, 10, 16)),  # over: nothing left
            task(None, due_date=date(2026, 10, 16)),  # no estimate: no demand
        ]
    )
    assert [(unit.segment, unit.minutes) for unit in units] == [(week(MONDAY), 400)]


def test_a_parent_plans_what_its_subtasks_leave_of_its_estimate() -> None:
    due = date(2026, 10, 16)
    units = units_of(
        [
            task(600, subtask_estimate_minutes=240, logged_minutes=60, due_date=due),
            task(600, subtask_estimate_minutes=600, due_date=due),  # all split up
        ]
    )
    assert [(unit.segment, unit.minutes) for unit in units] == [(week(MONDAY), 300)]


def test_a_repeating_parents_future_tasks_get_what_its_subtasks_leave() -> None:
    # The copies have no subtasks: they get the parent's own share, as spawn_repeats does.
    def series(estimate: int, subtasks: int) -> list[Unit]:
        weekly = task(
            estimate,
            subtask_estimate_minutes=subtasks,
            open=False,
            repeat=TaskRepeat.WEEKLY,
            repeat_period=MONDAY,
        )
        return units_of([weekly])

    assert series(600, 240)
    assert by_segment(series(600, 240)) == by_segment(series(360, 0))


def test_units_are_split_into_weeks_and_at_month_borders() -> None:
    # Monday 30 November to Friday 11 December: two weeks, the first across two months,
    # the second after the horizon.
    units = units_of([task(1000, start_date=date(2026, 11, 30), due_date=date(2026, 12, 11))])
    assert by_segment(units) == {
        week(date(2026, 11, 30)): 100,
        week(date(2026, 11, 30), date(2026, 12, 1)): 400,
    }


def test_a_share_keeps_its_total_across_segments() -> None:
    # Thursday and Friday in October's last week, Monday in November's first.
    units = units_of([task(100, start_date=date(2026, 10, 29), due_date=date(2026, 11, 2))])
    assert by_segment(units) == {
        week(date(2026, 10, 26)): 67,
        week(date(2026, 11, 2)): 33,
    }


def test_flags_go_with_the_units() -> None:
    late = task(300, due_date=date(2026, 10, 1), paused=True, blocked=True)
    [unit] = units_of([late])
    assert unit.flags == {OVERDUE, WorkloadFlag.PAUSED, WorkloadFlag.BLOCKED}
    assert (unit.task_id, unit.person_id, unit.source) == (late.id, ANNA, WorkloadSource.TASK)


def test_several_assignees_split_the_work_evenly() -> None:
    shared = task(100, assignees=(ANNA, BEN, CARLA), due_date=date(2026, 10, 16))
    units = units_of([shared], {ANNA: workdays(), BEN: workdays(), CARLA: workdays()})
    assert {unit.person_id: unit.minutes for unit in units} == {ANNA: 34, BEN: 33, CARLA: 33}


def test_each_assignee_follows_their_own_capacity() -> None:
    shared = task(600, assignees=(ANNA, BEN), start_date=TODAY, due_date=date(2026, 10, 20))
    # Anna is off this week, Ben works.
    anna = workdays(d2026_10_14=0, d2026_10_15=0, d2026_10_16=0)
    units = units_of([shared], {ANNA: anna, BEN: workdays()})
    assert {(unit.person_id, unit.segment.week if unit.segment else None) for unit in units} == {
        (ANNA, date(2026, 10, 19)),
        (BEN, MONDAY),
        (BEN, date(2026, 10, 19)),
    }
    assert sum(unit.minutes for unit in units if unit.person_id == ANNA) == 300


def test_inactive_assignees_get_nothing() -> None:
    mixed = PlanTask(
        id=uuid.uuid7(),
        project_id=ACME,
        estimate_minutes=300,
        logged_minutes=0,
        start_date=None,
        due_date=date(2026, 10, 16),
        assignees=(Assignee(ANNA, active=True), Assignee(BEN, active=False)),
    )
    former = PlanTask(
        id=uuid.uuid7(),
        project_id=WEB,
        estimate_minutes=300,
        logged_minutes=0,
        start_date=None,
        due_date=date(2026, 10, 16),
        assignees=(Assignee(BEN, active=False),),
    )
    units = units_of([mixed, former], {ANNA: workdays()})
    assert {(unit.project_id, unit.person_id, unit.minutes, unit.flags) for unit in units} == {
        (ACME, ANNA, 300, frozenset()),
        (WEB, None, 300, frozenset({UNASSIGNED})),
    }


def test_unassigned_work_is_spread_over_the_teams_capacity() -> None:
    nobody = task(600, assignees=(), start_date=TODAY, due_date=date(2026, 10, 19))
    # Anna is off this week; Ben works the whole time, so this week gets 3 of his 5 days.
    anna = workdays(d2026_10_14=0, d2026_10_15=0, d2026_10_16=0)
    units = units_of([nobody], {ANNA: anna, BEN: workdays()})
    assert {unit.segment: (unit.person_id, unit.minutes) for unit in units} == {
        week(MONDAY): (None, 360),
        week(date(2026, 10, 19)): (None, 240),
    }


def test_a_subtask_without_dates_uses_its_parents() -> None:
    parent_id = uuid.uuid7()
    subtask = task(
        300,
        parent_id=parent_id,
        parent_start_date=date(2026, 10, 19),
        parent_due_date=date(2026, 10, 23),
    )
    own_start = task(300, parent_id=parent_id, start_date=TODAY, parent_due_date=date(2026, 10, 23))
    units = units_of([subtask, own_start])
    assert {(unit.task_id, unit.segment) for unit in units} == {
        (subtask.id, week(date(2026, 10, 19))),
        # A date of its own: it keeps its own (no due date, so not spread).
        (own_start.id, None),
    }


def test_work_without_a_due_date_is_not_spread() -> None:
    undated = task(600, logged_minutes=60, assignees=(ANNA, BEN))
    units = units_of([undated])
    assert {(unit.person_id, unit.segment, unit.minutes) for unit in units} == {
        (ANNA, None, 270),
        (BEN, None, 270),
    }


def test_work_starting_after_the_horizon_is_left_out() -> None:
    later = task(600, start_date=date(2026, 12, 14), due_date=date(2026, 12, 18))
    assert units_of([later]) == []


def test_a_horizon_starting_later_still_spreads_from_today() -> None:
    later = Horizon(date(2026, 10, 19), date(2026, 10, 25), TODAY, HORIZON.until)
    # Wednesday to the next Friday: 8 working days, 3 of them before the horizon.
    units = units_of([task(800, due_date=date(2026, 10, 23))], horizon=later)
    assert by_segment(units) == {week(date(2026, 10, 19)): 500}


def test_repeating_tasks_project_their_future_tasks() -> None:
    weekly = task(
        120,
        due_date=date(2026, 10, 18),
        repeat=TaskRepeat.WEEKLY,
        repeat_period=MONDAY,
    )
    units = units_of([weekly])
    current = [unit for unit in units if PROJECTED not in unit.flags]
    projected = by_segment(unit for unit in units if PROJECTED in unit.flags)
    assert [(unit.segment, unit.minutes) for unit in current] == [(week(MONDAY), 120)]
    # One per week up to the horizon's end, each in its own week; the last one starts in
    # November and ends in December.
    assert projected == {
        week(date(2026, 10, 19)): 120,
        week(date(2026, 10, 26)): 120,
        week(date(2026, 11, 2)): 120,
        week(date(2026, 11, 9)): 120,
        week(date(2026, 11, 16)): 120,
        week(date(2026, 11, 23)): 120,
        week(date(2026, 11, 30)): 24,
        week(date(2026, 11, 30), date(2026, 12, 1)): 96,
    }
    assert {unit.task_id for unit in units} == {weekly.id}


def test_a_finished_repeating_task_still_projects_its_series() -> None:
    done = task(
        600,
        open=False,
        logged_minutes=900,
        due_date=date(2026, 10, 31),
        repeat=TaskRepeat.MONTHLY,
        repeat_period=date(2026, 10, 1),
    )
    units = units_of([done])
    # November in full (21 working days), December only up to the horizon (4 of 23 days).
    assert by_segment(units) == {
        week(date(2026, 11, 2)): 143,
        week(date(2026, 11, 9)): 143,
        week(date(2026, 11, 16)): 143,
        week(date(2026, 11, 23)): 143,
        week(date(2026, 11, 30)): 28,
        week(date(2026, 11, 30), date(2026, 12, 1)): 104,
    }
    assert all(unit.flags == {PROJECTED} for unit in units)


def test_projected_tasks_keep_only_the_active_assignees() -> None:
    weekly = PlanTask(
        id=uuid.uuid7(),
        project_id=ACME,
        estimate_minutes=60,
        logged_minutes=60,  # this week's is done
        start_date=None,
        due_date=date(2026, 11, 22),
        assignees=(Assignee(ANNA, active=True), Assignee(BEN, active=False)),
        paused=True,
        repeat=TaskRepeat.WEEKLY,
        repeat_period=date(2026, 11, 16),
    )
    short = Horizon(MONDAY, date(2026, 11, 29), TODAY, HORIZON.until)
    [unit] = units_of([weekly], horizon=short)
    # A fresh copy: not paused.
    assert (unit.person_id, unit.segment, unit.minutes, unit.flags) == (
        ANNA,
        week(date(2026, 11, 23)),
        60,
        frozenset({PROJECTED}),
    )


# --- capacity -------------------------------------------------------------------------


def test_capacity_counts_from_today_and_splits_at_month_borders() -> None:
    parts = {
        (part.segment, part.minutes)
        for part in capacity_segments({ANNA: workdays()}, HORIZON)
        if part.segment.week in (MONDAY, date(2026, 11, 30))
    }
    assert parts == {
        (week(MONDAY), 3 * 480),
        (week(date(2026, 11, 30)), 480),
        (week(date(2026, 11, 30), date(2026, 12, 1)), 4 * 480),
    }


# --- reservations ---------------------------------------------------------------------


def reservation(
    minutes_per_week: int,
    person: uuid.UUID | None = ANNA,
    starts_on: date = date(2026, 10, 19),
    ends_on: date = date(2026, 10, 23),
    project: uuid.UUID = ACME,
) -> Reservation:
    return Reservation(project, person, minutes_per_week, starts_on, ends_on)


KW43 = week(date(2026, 10, 19))


def reserved(
    tasks: Iterable[PlanTask],
    reservations: Iterable[Reservation],
    people: Iterable[uuid.UUID] = (ANNA,),
) -> dict[tuple[uuid.UUID, uuid.UUID | None, Segment | None], tuple[int, int]]:
    """The reservation units: (minutes, reserved minutes) by project, person and segment."""
    capacity = {person: workdays() for person in people}
    result = plan(list(tasks), capacity, list(reservations), HORIZON)
    return {
        (unit.project_id, unit.person_id, unit.segment): (unit.minutes, unit.reserved_minutes)
        for unit in result.units
        if unit.source == WorkloadSource.RESERVATION
    }


def kw43_task(minutes: int, **changes: Any) -> PlanTask:
    return task(minutes, start_date=date(2026, 10, 19), due_date=date(2026, 10, 23), **changes)


def test_a_reservation_counts_its_weekdays_from_today() -> None:
    units = reserved(
        [], [reservation(960, starts_on=date(2026, 10, 1), ends_on=date(2026, 10, 27))]
    )
    assert units == {
        (ACME, ANNA, week(MONDAY)): (576, 576),  # Wednesday to Friday: 3/5
        (ACME, ANNA, KW43): (960, 960),
        (ACME, ANNA, week(date(2026, 10, 26))): (384, 384),  # Monday and Tuesday
    }
    # Over before today, or only on a weekend: nothing.
    assert (
        reserved([], [reservation(500, starts_on=date(2026, 10, 1), ends_on=date(2026, 10, 13))])
        == {}
    )
    assert (
        reserved([], [reservation(500, starts_on=date(2026, 10, 17), ends_on=date(2026, 10, 18))])
        == {}
    )


def test_tasks_fill_a_reservation_up() -> None:
    units = reserved(
        [kw43_task(360), kw43_task(1200, project=WEB)],
        [
            reservation(960),
            reservation(600, project=WEB),
            reservation(300, project=WEB),
        ],
    )
    assert units == {
        (ACME, ANNA, KW43): (600, 960),
        # Two of the same project and person add up. Covered by the tasks, the reservation
        # still shows, with nothing left to add.
        (WEB, ANNA, KW43): (0, 900),
    }


def test_someones_reservation_is_filled_by_work_not_filling_a_persons() -> None:
    units = reserved(
        [kw43_task(600), kw43_task(200, assignees=(BEN,))],
        [reservation(480), reservation(600, person=None)],
        people=(ANNA, BEN),
    )
    # Anna's tasks cover her 480; her other 120 and Ben's 200 fill 320 of someone's 600.
    assert units == {
        (ACME, ANNA, KW43): (0, 480),
        (ACME, None, KW43): (280, 600),
    }


def test_tasks_fill_a_reservation_per_week_also_across_a_month_border() -> None:
    # The week of Monday 30 November: the Monday in November, the rest in December. A task
    # on the Monday fills the week's reservation, not only the Monday's fifth of it.
    monday, december = date(2026, 11, 30), date(2026, 12, 1)
    ten_hours = reservation(600, starts_on=monday, ends_on=date(2026, 12, 6))

    def on_monday(minutes: int, person: uuid.UUID = ANNA) -> PlanTask:
        return task(minutes, assignees=(person,), start_date=monday, due_date=monday)

    assert reserved([on_monday(600)], [ten_hours]) == {
        (ACME, ANNA, week(monday)): (0, 120),
        (ACME, ANNA, week(monday, december)): (0, 480),
    }
    # Partly filled: what's left is split like the reserved days.
    assert reserved([on_monday(100)], [ten_hours]) == {
        (ACME, ANNA, week(monday)): (100, 120),
        (ACME, ANNA, week(monday, december)): (400, 480),
    }
    # The same for someone's reservation, filled by anyone's task in the project.
    someone = replace(ten_hours, user_id=None)
    assert reserved([on_monday(600, BEN)], [someone], (ANNA, BEN)) == {
        (ACME, None, week(monday)): (0, 120),
        (ACME, None, week(monday, december)): (0, 480),
    }


def test_a_reservation_for_someone_inactive_is_for_someone() -> None:
    assert reserved([], [reservation(500, person=CARLA)]) == {(ACME, None, KW43): (500, 500)}
