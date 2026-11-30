"""The day plan: which tasks each person works on which day, from today on. Pure, like the
forecast whose fill it shares: each person's capacity filled day by day, earliest due date
first, a task after the other; what isn't done on a day goes on the next one.

Only what someone can plan for themselves gets in:

- dated work of an active assignee (several split it evenly); the reservations of a
  person take their part of each week first, as in the forecast;
- not work nobody has yet, nor someone's reservations: the team's to share out;
- not paused or blocked tasks: nothing to do on them now;
- not work without a due date: it's "nicht planbar" (as unestimated tasks are, which
  have no work to plan in the first place).

Projected repeats take their time like tasks, flagged as such. The capacity is the
service's: from the weekly hours, without holidays, absences and appointments.
"""

import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date

from kapok.workload.engine import (
    Capacity,
    Horizon,
    PlanTask,
    Reservation,
    Share,
    WorkloadFlag,
    reservation_units,
    task_shares,
    task_units,
)
from kapok.workload.forecast import Free

# Flags that keep a share out of the day plan.
NOT_NOW = frozenset({WorkloadFlag.PAUSED, WorkloadFlag.BLOCKED, WorkloadFlag.UNASSIGNED})


@dataclass(frozen=True)
class DayWork:
    """One person's minutes on one task on one day."""

    task_id: uuid.UUID
    project_id: uuid.UUID
    person_id: uuid.UUID
    day: date
    minutes: int
    due: date | None
    flags: frozenset[WorkloadFlag]
    # Begun on an earlier day of the plan.
    continued: bool
    # Goes on on a later day (or after the plan's end).
    continues: bool


def plannable(share: Share) -> bool:
    return share.due is not None and not share.flags & NOT_NOW


def day_plan(
    tasks: Iterable[PlanTask],
    capacity: Capacity,
    reservations: Sequence[Reservation],
    horizon: Horizon,
) -> list[DayWork]:
    """Each person's work per day from today to the horizon's `until`, by person and day
    in the order it's done (see the module)."""
    shares = task_shares(tasks, horizon)
    free = Free(capacity, horizon)
    if reservations:
        units = task_units(shares, capacity, horizon)
        people = list(free.people)
        for unit in reservation_units(reservations, units, horizon, people):
            if unit.segment is not None and unit.minutes and unit.person_id is not None:
                free.reserve([unit.person_id], unit.segment, unit.minutes)

    ordered = sorted(
        (share for share in shares if plannable(share)),
        key=lambda share: share.due or date.max,
    )
    work: list[DayWork] = []
    for share in ordered:
        person = share.person_id
        if person is None or person not in free.people:
            continue
        taken, left = free.take([person], free.start(share), share.minutes)
        flags = share.flags
        if share.due is not None and share.due < horizon.today:
            flags |= {WorkloadFlag.OVERDUE}
        work.extend(
            DayWork(
                task_id=share.task_id,
                project_id=share.project_id,
                person_id=person,
                day=free.day(part.index),
                minutes=part.minutes,
                due=share.due,
                flags=flags,
                continued=number > 0,
                continues=number < len(taken) - 1 or left > 0,
            )
            for number, part in enumerate(taken)
        )
    # Fill order is due-date order across days; each day lists its work in that order too.
    return sorted(work, key=lambda item: (item.person_id, item.day))


def per_day(work: Iterable[DayWork]) -> Mapping[tuple[uuid.UUID, date], list[DayWork]]:
    """The work by person and day, each in the order it's done."""
    days: dict[tuple[uuid.UUID, date], list[DayWork]] = {}
    for item in work:
        days.setdefault((item.person_id, item.day), []).append(item)
    return days
