"""The planning engine: open tasks (and reservations) as demand per project, person and
segment of the horizon. Pure functions over plain dataclasses, no database: the service
loads the inputs, and other features can re-run the steps on changed copies (conflicts)
or use the shares on their own (filling the capacity in due-date order).

The steps, each callable on its own:

1. `task_shares`: each task's remaining work, and the projected future tasks of repeating
   series, split between the active assignees (one share each).
2. `spread`: one dated share over the days of its window, in proportion to the capacity.
3. `task_units`: the shares spread and summed per segment.
4. `reservation_units`: what reservations add where the tasks don't cover them.
5. `capacity_segments`: everyone's capacity per segment.

`plan` runs them all. Days are the unit inside; results come per segment: a week, split in
two where a month begins, so weeks and months both add up from the same numbers.
"""

import math
import uuid
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from enum import StrEnum
from fractions import Fraction

from kapok.dates import days_between
from kapok.tasks.repeat import TaskRepeat, next_period, next_task_period, period_end

# Minutes per day of each active person (days not in it have none). Its keys are the
# people who can be planned.
type Capacity = Mapping[uuid.UUID, Mapping[date, int]]


class WorkloadFlag(StrEnum):
    # The due date has passed: all of it lands on today.
    OVERDUE = "overdue"
    # No capacity between start and due date: all of it lands on the due date.
    NO_CAPACITY = "no_capacity"
    BLOCKED = "blocked"
    PAUSED = "paused"
    # No active assignee: the work still needs someone.
    UNASSIGNED = "unassigned"
    # A repeating task's future task, which doesn't exist yet.
    PROJECTED_REPEAT = "projected_repeat"


class WorkloadSource(StrEnum):
    TASK = "task"
    RESERVATION = "reservation"


@dataclass(frozen=True)
class Assignee:
    user_id: uuid.UUID
    # Former teammates stay assigned, but get no work planned.
    active: bool


@dataclass(frozen=True)
class PlanTask:
    """A task as the engine sees it. Open tasks count with their remaining work; finished
    ones only as the newest task of a repeating series, whose future tasks are projected."""

    id: uuid.UUID
    project_id: uuid.UUID
    # The task's own estimate. A parent's covers its subtasks'; the estimated ones plan
    # their own work, so the parent plans what's left (see own_estimate_minutes). Logged:
    # the time on the task itself and on its unestimated subtasks, whose work is part of
    # what's left.
    estimate_minutes: int | None
    logged_minutes: int
    start_date: date | None
    due_date: date | None
    # The active subtasks' estimates added up.
    subtask_estimate_minutes: int = 0
    parent_id: uuid.UUID | None = None
    # A subtask's parent's dates, which it uses when it has none of its own: a changed
    # copy of a parent needs them changed on its subtasks too.
    parent_start_date: date | None = None
    parent_due_date: date | None = None
    assignees: tuple[Assignee, ...] = ()
    open: bool = True
    paused: bool = False
    blocked: bool = False
    # Set on the newest task of a series that goes on (not for paused ones).
    repeat: TaskRepeat | None = None
    repeat_period: date | None = None


@dataclass(frozen=True)
class Reservation:
    """Time set aside for a project before its tasks exist: so much a week, for someone
    (or, without `user_id`, for whoever will do it)."""

    project_id: uuid.UUID
    user_id: uuid.UUID | None
    minutes_per_week: int
    starts_on: date
    ends_on: date


@dataclass(frozen=True)
class Horizon:
    """The weeks shown, `first` (a Monday) to `last` (a Sunday), planned from `today` on:
    days that are over get nothing. Capacity is known up to `until` (at least `last`), so
    work due after the horizon is spread over its whole window; the days of a window
    reaching further count as an average day (see `spread`)."""

    first: date
    last: date
    today: date
    until: date

    @property
    def start(self) -> date:
        """The first day planned."""
        return max(self.first, self.today)

    def days(self) -> list[date]:
        return days_between(self.start, self.last)

    def __contains__(self, day: date) -> bool:
        return self.start <= day <= self.last


@dataclass(frozen=True, order=True)
class Segment:
    """A week (its Monday), or the part of it in one month (that month's first day)."""

    week: date
    month: date


def segment_of(day: date) -> Segment:
    return Segment(week=day - timedelta(days=day.weekday()), month=day.replace(day=1))


@dataclass(frozen=True)
class Share:
    """One person's part (none: nobody's yet) of one task's remaining work, or of a
    projected repeat, with the window it goes into. No due date: not spread at all."""

    task_id: uuid.UUID
    project_id: uuid.UUID
    person_id: uuid.UUID | None
    minutes: int
    start: date | None
    due: date | None
    flags: frozenset[WorkloadFlag] = frozenset()


@dataclass(frozen=True)
class Unit:
    """Planned minutes of one project, task and person (none: Nicht zugewiesen) in one
    segment; no segment for work without a due date ("Ohne Fälligkeit"). A reservation's
    unit has no task: its minutes are what the tasks leave uncovered, `reserved_minutes`
    all that's reserved in the segment (also when the tasks cover it all)."""

    source: WorkloadSource
    project_id: uuid.UUID
    task_id: uuid.UUID | None
    person_id: uuid.UUID | None
    segment: Segment | None
    minutes: int
    flags: frozenset[WorkloadFlag] = frozenset()
    reserved_minutes: int = 0


@dataclass(frozen=True)
class SegmentCapacity:
    person_id: uuid.UUID
    segment: Segment
    minutes: int


@dataclass(frozen=True)
class Plan:
    units: list[Unit]
    capacity: list[SegmentCapacity]


# --- 1. shares ------------------------------------------------------------------------


def own_estimate_minutes(task: PlanTask) -> int | None:
    """What of the task's estimate its estimated subtasks don't take (Task.own_estimate_minutes,
    also what a series' next task gets); empty without one."""
    if task.estimate_minutes is None:
        return None
    return max(0, task.estimate_minutes - task.subtask_estimate_minutes)


def remaining_minutes(task: PlanTask) -> int | None:
    """What's left of the task's own estimate (never below 0); empty without one."""
    own = own_estimate_minutes(task)
    if own is None:
        return None
    return max(0, own - task.logged_minutes)


def task_dates(task: PlanTask) -> tuple[date | None, date | None]:
    """Start and due date; a subtask without either uses its parent's."""
    if task.parent_id is not None and task.start_date is None and task.due_date is None:
        return task.parent_start_date, task.parent_due_date
    return task.start_date, task.due_date


def projected_periods(task: PlanTask, horizon: Horizon) -> list[date]:
    """The periods (Monday or 1st) of a repeating series' future tasks that start by the
    horizon's end, as spawn_repeats will create them."""
    if task.repeat is None or task.repeat_period is None:
        return []
    periods: list[date] = []
    period = next_task_period(task.repeat_period, task.repeat, horizon.today)
    while period <= horizon.last:
        periods.append(period)
        period = next_period(period, task.repeat)
    return periods


def split_evenly(minutes: int, count: int) -> list[int]:
    """Whole minutes in `count` near-equal parts (the first ones get a minute more)."""
    base, extra = divmod(minutes, count)
    return [base + (1 if index < extra else 0) for index in range(count)]


def task_shares(tasks: Iterable[PlanTask], horizon: Horizon) -> list[Share]:
    """Each open task's remaining work, and each future task of a repeating series that
    starts in the horizon (its estimate, from its period's first day to its due date),
    split evenly between the active assignees. Without one: a single share for nobody."""
    shares: list[Share] = []
    for task in tasks:
        status = frozenset(
            flag
            for flag, on in (
                (WorkloadFlag.PAUSED, task.paused),
                (WorkloadFlag.BLOCKED, task.blocked),
            )
            if on
        )
        parts: list[tuple[int, date | None, date | None, frozenset[WorkloadFlag]]] = []
        remaining = remaining_minutes(task)
        if task.open and remaining:
            parts.append((remaining, *task_dates(task), status))
        if task.repeat is not None and (projected := own_estimate_minutes(task)):
            # Fresh copies: not paused, no blockers, no subtasks.
            parts.extend(
                (
                    projected,
                    period,
                    period_end(period, task.repeat),
                    frozenset({WorkloadFlag.PROJECTED_REPEAT}),
                )
                for period in projected_periods(task, horizon)
            )
        people = [assignee.user_id for assignee in task.assignees if assignee.active]
        for minutes, start, due, flags in parts:
            if not people:
                shares.append(
                    Share(
                        task.id,
                        task.project_id,
                        None,
                        minutes,
                        start,
                        due,
                        flags | {WorkloadFlag.UNASSIGNED},
                    )
                )
                continue
            for person, part in zip(people, split_evenly(minutes, len(people)), strict=True):
                if part:
                    shares.append(Share(task.id, task.project_id, person, part, start, due, flags))
    return shares


# --- 2. spreading ---------------------------------------------------------------------


def spread(
    share: Share, capacity: Mapping[date, int], horizon: Horizon
) -> tuple[dict[date, Fraction], frozenset[WorkloadFlag]]:
    """Where a dated share's minutes go, by day, and the flags that adds: from its start
    (or today, if later) to its due date, in proportion to each day's capacity, so
    holidays and absences get nothing. Capacity is known up to the horizon's `until`:
    days after it count as an average day up to then, and their part isn't listed (no
    horizon reaches them). Overdue: all of it today. No capacity in the known window: all
    of it on the due date."""
    if share.due is None:
        raise ValueError("an undated share isn't spread")
    today = horizon.today
    if share.due < today:
        return {today: Fraction(share.minutes)}, frozenset({WorkloadFlag.OVERDUE})
    start = max(share.start or today, today)
    weights = {
        day: capacity.get(day, 0) for day in days_between(start, min(share.due, horizon.until))
    }
    known = sum(weights.values())
    if known == 0:
        return {share.due: Fraction(share.minutes)}, frozenset({WorkloadFlag.NO_CAPACITY})
    total = known + _beyond_until(share.due, capacity, horizon)
    return {
        day: share.minutes * minutes / total for day, minutes in weights.items() if minutes
    }, frozenset()


def _beyond_until(due: date, capacity: Mapping[date, int], horizon: Horizon) -> Fraction:
    """The capacity of the days after `until` up to `due`, which isn't loaded: as much as
    an average day from today to `until`. Without it, work due in two years would all
    land in the next one."""
    if due <= horizon.until:
        return Fraction(0)
    known = days_between(horizon.today, horizon.until)
    average = Fraction(sum(capacity.get(day, 0) for day in known), len(known))
    return average * (due - horizon.until).days


def team_capacity(capacity: Capacity) -> dict[date, int]:
    """Everyone's capacity added up per day: the weights for work nobody has yet."""
    total: dict[date, int] = defaultdict(int)
    for days in capacity.values():
        for day, minutes in days.items():
            total[day] += minutes
    return dict(total)


def round_parts[K](parts: Mapping[K, Fraction]) -> dict[K, int]:
    """Whole minutes that add up to the rounded total: rounded down, and the minutes left
    go to the parts that lost most (the earlier one on a tie)."""
    whole = {key: math.floor(value) for key, value in parts.items()}
    left = round(sum(parts.values(), Fraction(0))) - sum(whole.values())
    by_loss = sorted(parts, key=lambda key: parts[key] - whole[key], reverse=True)
    for key in by_loss[:left]:
        whole[key] += 1
    return whole


# --- 3. units -------------------------------------------------------------------------

type _UnitKey = tuple[
    WorkloadSource,
    uuid.UUID,
    uuid.UUID | None,
    uuid.UUID | None,
    Segment | None,
    frozenset[WorkloadFlag],
]


def _sort_key(unit: Unit) -> tuple[bool, Segment | None, str, str, str]:
    return (
        unit.segment is not None,  # undated first
        unit.segment,
        str(unit.project_id),
        str(unit.task_id or ""),
        str(unit.person_id or ""),
    )


def task_units(
    shares: Iterable[Share],
    capacity: Capacity,
    horizon: Horizon,
    team: Mapping[date, int] | None = None,
) -> list[Unit]:
    """The shares spread over their days and summed per segment of the horizon (what
    falls outside is left out), plus the undated ones as they are. Work nobody has yet is
    spread over the team's capacity: `team`, for a caller that has it added up already
    (team_capacity), or added up here when needed. Whole minutes: each share's parts still
    add up."""
    minutes: dict[_UnitKey, int] = defaultdict(int)
    for share in shares:
        if share.due is None:
            key = (
                WorkloadSource.TASK,
                share.project_id,
                share.task_id,
                share.person_id,
                None,
                share.flags,
            )
            minutes[key] += share.minutes
            continue
        if share.person_id is None:
            if team is None:
                team = team_capacity(capacity)
            weights = team
        else:
            weights = capacity.get(share.person_id, {})
        days, flags = spread(share, weights, horizon)
        by_segment: dict[Segment | None, Fraction] = defaultdict(Fraction)
        for day, part in days.items():
            by_segment[segment_of(day) if day in horizon else None] += part
        for segment, whole in round_parts(by_segment).items():
            if segment is not None and whole:
                key = (
                    WorkloadSource.TASK,
                    share.project_id,
                    share.task_id,
                    share.person_id,
                    segment,
                    share.flags | flags,
                )
                minutes[key] += whole
    units = [
        Unit(source, project_id, task_id, person_id, segment, total, flags)
        for (source, project_id, task_id, person_id, segment, flags), total in minutes.items()
    ]
    return sorted(units, key=_sort_key)


# --- 4. reservations ------------------------------------------------------------------


def reserved_by_segment(reservation: Reservation, horizon: Horizon) -> dict[Segment, Fraction]:
    """A reservation's minutes per segment: a fifth of its weekly amount for each weekday
    (Monday to Friday) it covers in the horizon, from today on."""
    reserved: dict[Segment, Fraction] = defaultdict(Fraction)
    for day in days_between(
        max(reservation.starts_on, horizon.start), min(reservation.ends_on, horizon.last)
    ):
        if day.weekday() < 5:
            reserved[segment_of(day)] += Fraction(reservation.minutes_per_week, 5)
    return dict(reserved)


def _split(total: int, weights: Mapping[Segment, Fraction]) -> dict[Segment, int]:
    """`total` whole minutes in proportion to the weights (the earlier segment on a tie)."""
    whole = sum(weights.values(), Fraction(0))
    return round_parts({segment: total * weights[segment] / whole for segment in sorted(weights)})


def reservation_units(
    reservations: Iterable[Reservation],
    units: Iterable[Unit],
    horizon: Horizon,
    people: Collection[uuid.UUID],
) -> list[Unit]:
    """What reservations add to the task units, per project, person and week: the demand
    is the larger of the two, so a reservation is a floor the tasks fill up and nothing
    counts twice. A unit's minutes are what the tasks leave uncovered (often 0, still
    listed so the reservation shows), split over the week's segments like the reserved
    days. Several reservations of the same project and person add up. A reservation for
    someone (or someone no longer active) is filled by the project's task work that isn't
    already filling a person's reservation; what's left goes to Nicht zugewiesen."""
    # Per project, person and week (its Monday): what's reserved in each segment.
    reserved: dict[tuple[uuid.UUID, uuid.UUID | None, date], dict[Segment, Fraction]] = defaultdict(
        lambda: defaultdict[Segment, Fraction](Fraction)
    )
    for reservation in reservations:
        person = reservation.user_id if reservation.user_id in people else None
        for segment, part in reserved_by_segment(reservation, horizon).items():
            reserved[(reservation.project_id, person, segment.week)][segment] += part

    tasks: dict[tuple[uuid.UUID, uuid.UUID | None, date], int] = defaultdict(int)
    project_tasks: dict[tuple[uuid.UUID, date], int] = defaultdict(int)
    for unit in units:
        if unit.source == WorkloadSource.TASK and unit.segment is not None:
            tasks[(unit.project_id, unit.person_id, unit.segment.week)] += unit.minutes
            project_tasks[(unit.project_id, unit.segment.week)] += unit.minutes

    result: list[Unit] = []
    filled_by_people: dict[tuple[uuid.UUID, date], int] = defaultdict(int)
    # People's reservations first: what their tasks fill can't fill someone's too.
    for (project_id, person_id, week), segments in sorted(
        reserved.items(), key=lambda item: item[0][1] is None
    ):
        whole = math.floor(sum(segments.values(), Fraction(0)) + Fraction(1, 2))
        if whole == 0:
            continue
        if person_id is None:
            filling = project_tasks[(project_id, week)] - filled_by_people[(project_id, week)]
        else:
            filling = tasks[(project_id, person_id, week)]
            filled_by_people[(project_id, week)] += min(whole, filling)
        reserved_parts = _split(whole, segments)
        uncovered = _split(max(0, whole - filling), segments)
        result.extend(
            Unit(
                WorkloadSource.RESERVATION,
                project_id,
                None,
                person_id,
                segment,
                uncovered[segment],
                reserved_minutes=part,
            )
            for segment, part in reserved_parts.items()
            if part
        )
    return sorted(result, key=_sort_key)


# --- 5. capacity ----------------------------------------------------------------------


def capacity_segments(capacity: Capacity, horizon: Horizon) -> list[SegmentCapacity]:
    """Everyone's capacity per segment of the horizon, from today on (zeros included)."""
    result: list[SegmentCapacity] = []
    for person_id, days in capacity.items():
        totals: dict[Segment, int] = defaultdict(int)
        for day in horizon.days():
            totals[segment_of(day)] += days.get(day, 0)
        result.extend(
            SegmentCapacity(person_id, segment, minutes)
            for segment, minutes in sorted(totals.items())
        )
    return result


def plan(
    tasks: Iterable[PlanTask],
    capacity: Capacity,
    reservations: Sequence[Reservation],
    horizon: Horizon,
) -> Plan:
    """All steps: the units of the tasks and reservations, and the capacity."""
    units = task_units(task_shares(tasks, horizon), capacity, horizon)
    return Plan(
        units=[*units, *reservation_units(reservations, units, horizon, capacity.keys())],
        capacity=capacity_segments(capacity, horizon),
    )
