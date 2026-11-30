"""Due-date risk and finish dates: everyone's capacity filled day by day from today, as if
each person worked through their tasks one after the other, earliest due date first. Pure,
like the engine whose shares it fills (several assignees split a task evenly, subtasks
use their parent's dates, repeating series are projected).

The order of the fill:

1. What reservations add where the tasks don't cover them (the engine's reservation
   units) takes its part of each week's capacity first.
2. Each person's dated work, earliest due date first, so overdue work comes first of all.
   A share can't be worked before its start date.
3. Work nobody has yet: someone's reservations, then the dated tasks, in what the people's
   own work leaves of the team's capacity.
4. Work without a due date last: each person's, then nobody's.

A task is at risk when a share of it isn't done by its due date. Overdue tasks are flagged
as such already and aren't also at risk; undated ones never are. Projected repeats take
capacity, but aren't tasks yet: no finish date of their own, none for their project. The
fill ends at the horizon's `until`: what isn't done by then has no finish date.
"""

import uuid
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from fractions import Fraction

from kapok.workload.engine import (
    Capacity,
    Horizon,
    PlanTask,
    Reservation,
    Segment,
    Share,
    WorkloadFlag,
    reservation_units,
    round_parts,
    segment_of,
    task_shares,
    task_units,
)


@dataclass(frozen=True)
class TaskFinish:
    """When a task with work left would be done: the day its last share is."""

    task_id: uuid.UUID
    project_id: uuid.UUID
    due: date | None
    # Empty: not by the end of the fill.
    finishes_on: date | None
    at_risk: bool


@dataclass(frozen=True)
class Forecast:
    tasks: list[TaskFinish]
    # When each project's last task with work left would be done (undated ones too).
    # Empty: not by the end of the fill.
    projects: dict[uuid.UUID, date | None]


# Minutes left per day, from today on; one list per person.
type _Days = list[int]


@dataclass(frozen=True)
class Taken:
    """Minutes of one person's day (its index from today) that a share took."""

    index: int
    person_id: uuid.UUID
    minutes: int


class Free:
    """What's left of everyone's capacity, per day from today to the horizon's `until`."""

    def __init__(self, capacity: Capacity, horizon: Horizon) -> None:
        self.today = horizon.today
        self.length = max(0, (horizon.until - horizon.today).days + 1)
        days = [self.today + timedelta(days=index) for index in range(self.length)]
        self.people: dict[uuid.UUID, _Days] = {
            person: [minutes.get(day, 0) for day in days] for person, minutes in capacity.items()
        }
        self.segments: dict[Segment, list[int]] = defaultdict(list)
        for index, day in enumerate(days):
            self.segments[segment_of(day)].append(index)
        # Per person, no day before this one has anything left (a lower bound, so whole
        # weeks that are full aren't walked through again).
        self.cursor: dict[uuid.UUID, int] = dict.fromkeys(self.people, 0)

    def first_free(self, people: Iterable[uuid.UUID]) -> int:
        """The first day any of `people` has time left."""
        first = self.length
        for person in people:
            days = self.people[person]
            cursor = self.cursor[person]
            while cursor < self.length and days[cursor] == 0:
                cursor += 1
            self.cursor[person] = cursor
            first = min(first, cursor)
        return first

    def start(self, share: Share) -> int:
        """The first day a share can be worked: today, or its start date if later."""
        if share.start is None:
            return 0
        return max(0, (share.start - self.today).days)

    def day(self, index: int) -> date:
        return self.today + timedelta(days=index)

    def take(
        self, people: Sequence[uuid.UUID], first: int, minutes: int
    ) -> tuple[list[Taken], int]:
        """Takes `minutes` day by day from `first` on, each day all that's left of `people`
        (in their order): what was taken, and the minutes left over at the end."""
        taken: list[Taken] = []
        for index in range(max(first, self.first_free(people)), self.length):
            for person in people:
                left = self.people[person]
                part = min(left[index], minutes)
                if part:
                    left[index] -= part
                    minutes -= part
                    taken.append(Taken(index, person, part))
            if minutes == 0:
                break
        return taken, minutes

    def fill(self, people: Sequence[uuid.UUID], first: int, minutes: int) -> date | None:
        """`take`: the day it's done, or None when not by the end."""
        if minutes == 0:
            index = max(first, self.first_free(people))
            return self.day(index) if index < self.length else None
        taken, left = self.take(people, first, minutes)
        return None if left else self.day(taken[-1].index)

    def fill_share(self, share: Share) -> date | None:
        """A share into its person's capacity, or nobody's into the whole team's."""
        if share.person_id is None:
            people = list(self.people)
        elif share.person_id in self.people:
            people = [share.person_id]
        else:
            return None  # not in the capacity: nobody to do it
        return self.fill(people, self.start(share), share.minutes)

    def reserve(self, people: Sequence[uuid.UUID], segment: Segment, minutes: int) -> None:
        """Takes `minutes` (at most all that's left) from the segment's days, in proportion
        to what's left of `people` on each, and within a day from them in order."""
        days = [self.people[person] for person in people]
        left = {index: sum(person[index] for person in days) for index in self.segments[segment]}
        total = sum(left.values())
        if total == 0:
            return
        amount = min(minutes, total)
        parts = round_parts(
            {index: Fraction(amount * free, total) for index, free in left.items() if free}
        )
        for index, part in parts.items():
            for person in days:
                taken = min(person[index], part)
                person[index] -= taken
                part -= taken


def _last(days: Iterable[date | None]) -> date | None:
    """The latest of the days; None when one of them is (not done by the end)."""
    latest: date | None = None
    for day in days:
        if day is None:
            return None
        latest = day if latest is None else max(latest, day)
    return latest


def _late(due: date | None, finish: date | None, horizon: Horizon) -> bool:
    """Whether work due on `due` would be done too late. Overdue work is flagged as such
    already; work due after the fill's end that isn't done by then may still make it."""
    if due is None or due < horizon.today:
        return False
    if finish is None:
        return due <= horizon.until
    return finish > due


def forecast(
    tasks: Iterable[PlanTask],
    capacity: Capacity,
    reservations: Sequence[Reservation],
    horizon: Horizon,
) -> Forecast:
    """Each task's finish and risk, and each project's finish date (see the module)."""
    shares = list(enumerate(task_shares(tasks, horizon)))
    free = Free(capacity, horizon)
    people = list(free.people)

    someones: list[tuple[Segment, int]] = []
    if reservations:
        units = task_units((share for _, share in shares), capacity, horizon)
        for unit in reservation_units(reservations, units, horizon, people):
            if unit.segment is None or unit.minutes == 0:
                continue
            if unit.person_id is None:
                someones.append((unit.segment, unit.minutes))
            else:
                free.reserve([unit.person_id], unit.segment, unit.minutes)

    def due_first(*, dated: bool, assigned: bool) -> list[tuple[int, Share]]:
        chosen = [
            (number, share)
            for number, share in shares
            if (share.due is not None) == dated and (share.person_id is not None) == assigned
        ]
        return sorted(chosen, key=lambda item: item[1].due or date.max)

    finishes: dict[int, date | None] = {}
    for number, share in due_first(dated=True, assigned=True):
        finishes[number] = free.fill_share(share)
    for segment, minutes in someones:
        free.reserve(people, segment, minutes)
    for dated, assigned in ((True, False), (False, True), (False, False)):
        for number, share in due_first(dated=dated, assigned=assigned):
            finishes[number] = free.fill_share(share)

    # A task is done when its last share is; projected repeats aren't tasks yet.
    firsts: dict[uuid.UUID, Share] = {}
    by_task: dict[uuid.UUID, list[date | None]] = defaultdict(list)
    for number, share in shares:
        if WorkloadFlag.PROJECTED_REPEAT not in share.flags:
            firsts.setdefault(share.task_id, share)
            by_task[share.task_id].append(finishes[number])
    result: list[TaskFinish] = []
    by_project: dict[uuid.UUID, list[date | None]] = defaultdict(list)
    for task_id, share in firsts.items():
        finish = _last(by_task[task_id])
        result.append(
            TaskFinish(
                task_id=task_id,
                project_id=share.project_id,
                due=share.due,
                finishes_on=finish,
                at_risk=_late(share.due, finish, horizon),
            )
        )
        by_project[share.project_id].append(finish)
    return Forecast(
        tasks=result,
        projects={project_id: _last(days) for project_id, days in by_project.items()},
    )
