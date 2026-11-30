"""Conflicts and suggestions on plain data: no database, no app."""

import random
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import replace
from datetime import date, timedelta
from typing import Any

from kapok.projects.budget import BudgetPeriod
from kapok.tasks.repeat import TaskRepeat
from kapok.workload.conflicts import (
    MAX_SUGGESTIONS,
    Budget,
    BudgetCheck,
    CellLoad,
    Change,
    Conflict,
    Loads,
    Situation,
    Suggestion,
    WorkloadMove,
    WorkloadResult,
    _Search,  # pyright: ignore[reportPrivateUsage]
    apply_changes,
    budget_checks,
    find_conflicts,
    planned_by_week,
)
from kapok.workload.engine import (
    Assignee,
    Horizon,
    PlanTask,
    Reservation,
    WorkloadSource,
    plan,
)

TODAY = date(2026, 10, 14)  # a Wednesday in KW 42
KW42, KW43, KW44, KW45 = (date(2026, 10, 12) + timedelta(weeks=n) for n in range(4))
UNTIL = date(2027, 3, 31)
ANNA, BEN, CARLA, DORA = uuid.uuid7(), uuid.uuid7(), uuid.uuid7(), uuid.uuid7()
ACME, WEB = uuid.uuid7(), uuid.uuid7()
WEEK = 5 * 480

POSTPONE = WorkloadMove.POSTPONE
HAND_OVER = WorkloadMove.HAND_OVER
PULL_FORWARD = WorkloadMove.PULL_FORWARD
SCHEDULE = WorkloadMove.SCHEDULE
ASSIGN = WorkloadMove.ASSIGN

RESOLVES = WorkloadResult.RESOLVES
REDUCES = WorkloadResult.REDUCES
DISTRIBUTES = WorkloadResult.DISTRIBUTES


def horizon(weeks: int = 8) -> Horizon:
    return Horizon(KW42, KW42 + timedelta(weeks=weeks, days=-1), TODAY, UNTIL)


def workdays() -> dict[date, int]:
    """Monday to Friday, 8 hours a day, from today on."""
    return {
        TODAY + timedelta(days=offset): 480 if (TODAY + timedelta(days=offset)).weekday() < 5 else 0
        for offset in range((UNTIL - TODAY).days + 1)
    }


def task(
    estimate: int,
    start: date | None,
    due: date | None,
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
        start_date=start,
        due_date=due,
        assignees=tuple(Assignee(person, active=True) for person in assignees),
    )
    return replace(planned, **changes)


def in_week(monday: date, minutes: int, **fields: Any) -> PlanTask:
    """A task from the week's Monday to its Friday."""
    return task(minutes, monday, monday + timedelta(days=4), **fields)


def situation(
    tasks: Sequence[PlanTask],
    people: Iterable[uuid.UUID] = (ANNA,),
    weeks: int = 8,
    **fields: Any,
) -> Situation:
    return Situation(
        tasks=tasks,
        capacity={person: workdays() for person in people},
        reservations=fields.pop("reservations", ()),
        horizon=horizon(weeks),
        **fields,
    )


def only_conflict(found: Iterable[Conflict]) -> Conflict:
    [conflict] = found
    return conflict


def described(suggestion: Suggestion) -> tuple[WorkloadMove, uuid.UUID, Change]:
    return (suggestion.move, suggestion.task.id, suggestion.change)


# --- what a conflict is ---------------------------------------------------------------


def test_an_overplanned_week_is_a_conflict_with_its_overflow() -> None:
    full = in_week(KW43, WEEK)
    extra = in_week(KW43, 600)
    near = in_week(KW44, 2000)  # orange, not a conflict
    conflict = only_conflict(find_conflicts(situation([full, extra, near])).conflicts)
    assert conflict.cell == CellLoad(ANNA, KW43, WEEK + 600, WEEK)
    assert conflict.cell.overflow == 600


def test_the_work_in_a_conflict_is_ordered_by_how_movable_it_is() -> None:
    late = task(900, KW43, date(2026, 11, 6))  # three weeks: 300 in KW 43
    small = in_week(KW43, 600)
    big = in_week(KW43, 1200)
    blocked = in_week(KW43, 300, blocked=True)
    overdue = task(200, None, date(2026, 10, 9))  # lands on today (KW 42)
    weekly = task(
        300, None, date(2026, 10, 18), repeat=TaskRepeat.WEEKLY, repeat_period=KW42, open=False
    )
    reserved = Reservation(WEB, ANNA, 900, KW43, KW43 + timedelta(days=4))
    found = find_conflicts(
        situation([late, small, big, blocked, overdue, weekly], reservations=[reserved])
    )
    conflict = only_conflict(found.conflicts)
    assert conflict.cell.week == KW43
    # Latest due date first, then smallest share; blocked after them; what can't be
    # moved (a future repeat, a reservation) last.
    assert [(item.task_id, item.minutes, item.movable) for item in conflict.items] == [
        (late.id, 300, True),
        (small.id, 600, True),
        (big.id, 1200, True),
        (blocked.id, 300, True),
        (weekly.id, 300, False),
        (None, 900, False),
    ]
    assert conflict.items[-1].source == WorkloadSource.RESERVATION


def test_nobodys_work_conflicts_when_the_team_has_no_room_for_it() -> None:
    anna = in_week(KW43, 1800)
    nobody = in_week(KW43, 1500, assignees=())
    fits = find_conflicts(situation([anna, nobody], people=(ANNA, BEN))).conflicts
    assert fits == []  # Anna has 600 left, Ben 2400

    more = in_week(KW43, 1600, assignees=())
    conflict = only_conflict(
        find_conflicts(situation([anna, nobody, more], people=(ANNA, BEN))).conflicts
    )
    assert conflict.cell == CellLoad(None, KW43, 3100, 3000)


def test_nothing_movable_means_no_suggestions() -> None:
    reserved = Reservation(ACME, ANNA, WEEK, KW43, KW43 + timedelta(days=4))
    weekly = task(
        600,
        None,
        date(2026, 10, 18),
        project=WEB,
        repeat=TaskRepeat.WEEKLY,
        repeat_period=KW42,
        open=False,
    )
    conflict = only_conflict(find_conflicts(situation([weekly], reservations=[reserved])).conflicts)
    assert conflict.cell == CellLoad(ANNA, KW43, WEEK + 600, WEEK)
    assert not any(item.movable for item in conflict.items)
    assert conflict.suggestions == ()


# --- the moves ------------------------------------------------------------------------


def test_postpone_goes_to_the_next_week_with_room_without_a_new_red_cell() -> None:
    full = in_week(KW43, WEEK)
    extra = in_week(KW43, 1200)
    # KW 44 has room for 900 only, so a week later would over-plan it.
    next_week = in_week(KW44, 1500)
    conflict = only_conflict(find_conflicts(situation([full, extra, next_week])).conflicts)
    # Smallest share first; two weeks later each fits, and nothing else is possible.
    assert [described(suggestion) for suggestion in conflict.suggestions] == [
        (POSTPONE, extra.id, Change(extra.id, start_date=KW45, due_date=KW45 + timedelta(days=4))),
        (POSTPONE, full.id, Change(full.id, start_date=KW45, due_date=KW45 + timedelta(days=4))),
    ]
    first = conflict.suggestions[0]
    assert first.resolves
    assert first.cells == (CellLoad(ANNA, KW43, WEEK, WEEK), CellLoad(ANNA, KW45, 1200, WEEK))


def test_postpone_keeps_a_missing_start_date_missing() -> None:
    due_only = task(1800, None, date(2026, 10, 16))  # from today: 360 too much this week
    conflict = only_conflict(find_conflicts(situation([due_only])).conflicts)
    assert conflict.cell == CellLoad(ANNA, KW42, 1800, 3 * 480)
    [suggestion] = conflict.suggestions
    assert suggestion.change == Change(due_only.id, due_date=date(2026, 10, 23))
    # Spread from today to the next Friday: 3 of its 8 days are this week.
    assert suggestion.cells == (
        CellLoad(ANNA, KW42, 675, 3 * 480),
        CellLoad(ANNA, KW43, 1125, WEEK),
    )


def test_postpone_stops_before_a_task_it_holds_up() -> None:
    full = in_week(KW43, WEEK)
    blocker = in_week(KW43, 1200)
    dependent = task(300, date(2026, 10, 28), date(2026, 11, 6), assignees=(BEN,))
    found = find_conflicts(
        situation(
            [full, blocker, dependent], people=(ANNA, BEN), blockers={dependent.id: [blocker.id]}
        )
    )
    conflict = only_conflict(found.conflicts)
    # A week later would be due on 30 October, after the dependent's start.
    assert not any(s.move == POSTPONE and s.task.id == blocker.id for s in conflict.suggestions)
    # Without the link, it moves.
    unlinked = only_conflict(
        find_conflicts(situation([full, blocker, dependent], people=(ANNA, BEN))).conflicts
    )
    assert any(s.move == POSTPONE and s.task.id == blocker.id for s in unlinked.suggestions)


def test_postpone_stays_in_the_horizon() -> None:
    full = in_week(KW43, WEEK)
    extra = in_week(KW43, 1200)
    assert (
        only_conflict(find_conflicts(situation([full, extra], weeks=2)).conflicts).suggestions == ()
    )


def test_postpone_stops_before_the_next_task_of_a_series() -> None:
    full = in_week(KW43, WEEK)
    weekly = task(1200, None, date(2026, 10, 25), repeat=TaskRepeat.WEEKLY, repeat_period=KW43)
    # Due a week earlier than its period's end: a week later is still before the next.
    monthly = task(
        1200,
        KW43,
        KW43 + timedelta(days=4),
        repeat=TaskRepeat.MONTHLY,
        repeat_period=date(2026, 10, 1),
    )
    weekly_conflict = only_conflict(find_conflicts(situation([full, weekly])).conflicts)
    assert all(s.task.id != weekly.id for s in weekly_conflict.suggestions)
    monthly_conflict = only_conflict(find_conflicts(situation([full, monthly])).conflicts)
    assert [described(s) for s in monthly_conflict.suggestions] == [
        (
            POSTPONE,
            monthly.id,
            Change(monthly.id, start_date=KW44, due_date=KW44 + timedelta(days=4)),
        ),
        (POSTPONE, full.id, Change(full.id, start_date=KW44, due_date=KW44 + timedelta(days=4))),
    ]


def test_hand_over_asks_the_project_people_first_and_names_two() -> None:
    mine = in_week(KW43, WEEK + 1200)
    # Carla works on the project, Dora logged time on it, Ben has nothing to do with it.
    carlas = task(600, None, None, assignees=(CARLA,))
    found = find_conflicts(
        situation(
            [mine, carlas],
            people=(ANNA, BEN, CARLA, DORA),
            weeks=2,  # nowhere to move it
            logged={ACME: [DORA, ANNA]},
        )
    )
    conflict = only_conflict(found.conflicts)
    # Joining is enough: the work is split in half.
    assert [described(s) for s in conflict.suggestions] == [
        (HAND_OVER, mine.id, Change(mine.id, add=(CARLA,))),
        (HAND_OVER, mine.id, Change(mine.id, add=(DORA,))),
    ]
    assert conflict.suggestions[0].cells == (
        CellLoad(ANNA, KW43, 1800, WEEK),
        CellLoad(CARLA, KW43, 1800, WEEK),
    )


def test_hand_over_replaces_when_joining_isnt_enough() -> None:
    mine = in_week(KW43, WEEK)
    shared = in_week(KW43, 1200)
    conflict = only_conflict(
        find_conflicts(situation([mine, shared], people=(ANNA, BEN), weeks=2)).conflicts
    )
    # Ben joining the small task leaves Anna 600 over; taking it over clears it. Joining
    # the big one is enough.
    assert [described(s) for s in conflict.suggestions] == [
        (HAND_OVER, shared.id, Change(shared.id, add=(BEN,), remove=(ANNA,))),
        (HAND_OVER, mine.id, Change(mine.id, add=(BEN,))),
    ]


def test_pull_forward_only_what_starts_later_and_isnt_blocked() -> None:
    full = in_week(KW44, WEEK)
    later = in_week(KW44, 1200)
    blocked = in_week(KW44, 300, blocked=True)
    conflict = only_conflict(find_conflicts(situation([full, later, blocked], weeks=3)).conflicts)
    # Too far to postpone. Pulling the big one forward clears the week; the smaller one
    # only makes it smaller (the blocked one stays).
    assert [(*described(s), s.result) for s in conflict.suggestions] == [
        (
            PULL_FORWARD,
            full.id,
            Change(full.id, start_date=KW43, due_date=KW43 + timedelta(days=4)),
            RESOLVES,
        ),
        (
            PULL_FORWARD,
            later.id,
            Change(later.id, start_date=KW43, due_date=KW43 + timedelta(days=4)),
            REDUCES,
        ),
    ]
    # Nothing starts after today in this week's conflict.
    started = only_conflict(
        find_conflicts(situation([task(WEEK, None, date(2026, 10, 16))], weeks=3)).conflicts
    )
    assert all(s.move != PULL_FORWARD for s in started.suggestions)


def test_nobodys_work_is_moved_or_assigned() -> None:
    anna = in_week(KW43, 1800)
    big = in_week(KW43, 1600, assignees=())
    small = in_week(KW43, 1500, assignees=())
    conflict = only_conflict(
        find_conflicts(situation([anna, big, small], people=(ANNA, BEN))).conflicts
    )
    # Moving either clears it; assigning only shares out nobody's work (it adds no
    # capacity, so the overflow stays). Ben has room for either, Anna for neither.
    assert [(s.move, s.task.id, s.change.add, s.result) for s in conflict.suggestions] == [
        (POSTPONE, small.id, (), RESOLVES),
        (POSTPONE, big.id, (), RESOLVES),
        (ASSIGN, small.id, (BEN,), DISTRIBUTES),
    ]
    assert conflict.suggestions[2].cells[-1].overflow == conflict.cell.overflow


def test_at_most_three_suggestions_smallest_change_first() -> None:
    tasks = [in_week(KW43, 600) for _ in range(5)]
    conflict = only_conflict(find_conflicts(situation(tasks, people=(ANNA, BEN))).conflicts)
    assert len(conflict.suggestions) == MAX_SUGGESTIONS
    # No date shift beats any: hand-overs first.
    assert [s.move for s in conflict.suggestions] == [HAND_OVER] * MAX_SUGGESTIONS


def test_a_parents_move_takes_its_undated_subtasks_along() -> None:
    other = in_week(KW43, 1200)
    parent = in_week(KW43, 600)
    subtask = task(
        1200,
        None,
        None,
        parent_id=parent.id,
        parent_start_date=parent.start_date,
        parent_due_date=parent.due_date,
    )
    conflict = only_conflict(find_conflicts(situation([other, parent, subtask])).conflicts)
    assert conflict.cell == CellLoad(ANNA, KW43, 3000, WEEK)
    first = conflict.suggestions[0]
    assert described(first) == (
        POSTPONE,
        parent.id,
        Change(parent.id, start_date=KW44, due_date=KW44 + timedelta(days=4)),
    )
    # The subtask uses the parent's dates, so it moves along.
    assert first.cells == (CellLoad(ANNA, KW43, 1200, WEEK), CellLoad(ANNA, KW44, 1800, WEEK))


def test_moves_are_checked_in_the_weeks_before_the_ones_shown() -> None:
    # KW 45 and 46 are shown. Before them, KW 43 is over-planned and KW 44 full.
    kw46 = KW45 + timedelta(weeks=1)
    before = [in_week(KW43, WEEK), in_week(KW43, 600), in_week(KW44, WEEK)]
    full, extra = in_week(KW45, WEEK), in_week(KW45, 1200)
    undated = task(600, None, None)
    shown = Horizon(KW45, kw46 + timedelta(days=6), TODAY, UNTIL)
    found = find_conflicts(replace(situation([*before, full, extra, undated]), horizon=shown))
    # Only the weeks shown have conflicts.
    conflict = only_conflict(found.conflicts)
    assert conflict.cell == CellLoad(ANNA, KW45, WEEK + 1200, WEEK)
    # Pulling forward would over-plan KW 44 (or KW 43 more): only a week later is left.
    assert [described(s) for s in conflict.suggestions] == [
        (POSTPONE, extra.id, Change(extra.id, start_date=kw46, due_date=kw46 + timedelta(days=4))),
        (POSTPONE, full.id, Change(full.id, start_date=kw46, due_date=kw46 + timedelta(days=4))),
    ]
    # Spread from today, the undated work fits this week, not through the full weeks.
    [work] = found.undated
    assert [s.change for s in work.suggestions] == [Change(undated.id, due_date=date(2026, 10, 16))]


# --- work without a due date ----------------------------------------------------------


def test_without_suggestions_only_whats_wrong() -> None:
    tasks = [in_week(KW43, 3 * WEEK // 4), in_week(KW43, WEEK // 2), task(600, None, None)]
    full = find_conflicts(situation(tasks, people=(ANNA, BEN)))
    found = find_conflicts(situation(tasks, people=(ANNA, BEN)), suggest=False)
    assert full.conflicts[0].suggestions
    assert full.undated[0].suggestions
    assert found.conflicts == [replace(full.conflicts[0], suggestions=())]
    assert found.undated == [replace(full.undated[0], suggestions=())]
    assert found.budgets == full.budgets


def test_the_callers_plan_gives_the_same_conflicts() -> None:
    tasks = [
        in_week(KW43, 3 * WEEK // 4),
        in_week(KW43, WEEK // 2, assignees=()),
        in_week(KW44, WEEK, assignees=(BEN,), project=WEB),
        task(600, None, None),
    ]
    reserved = Reservation(WEB, BEN, 600, KW43, KW45 + timedelta(days=6))
    given = situation(tasks, people=(ANNA, BEN), reservations=[reserved])
    made = plan(given.tasks, given.capacity, given.reservations, given.horizon)
    assert find_conflicts(given, plan=made) == find_conflicts(given)
    # Made for later weeks, the plan isn't the one the search needs (from this week on).
    shown = replace(given, horizon=Horizon(KW44, KW45 + timedelta(days=6), TODAY, UNTIL))
    later = plan(shown.tasks, shown.capacity, shown.reservations, shown.horizon)
    assert find_conflicts(shown, plan=later) == find_conflicts(shown)


def test_undated_work_gets_a_due_date_in_the_first_week_with_room() -> None:
    this_week = task(3 * 480, None, date(2026, 10, 16))
    undated = task(600, None, None)
    found = find_conflicts(situation([this_week, undated]))
    assert found.conflicts == []
    [work] = found.undated
    assert (work.person_id, [item.task_id for item in work.items]) == (ANNA, [undated.id])
    # This week is full, so spread from today it never fits: next week, from Monday.
    [suggestion] = work.suggestions
    assert suggestion.move == SCHEDULE
    assert suggestion.change == Change(
        undated.id, start_date=KW43, due_date=KW43 + timedelta(days=4)
    )
    assert suggestion.cells == (CellLoad(ANNA, KW43, 600, WEEK),)


def test_undated_work_isnt_due_after_a_task_it_holds_up_starts() -> None:
    this_week = task(3 * 480, None, date(2026, 10, 16))
    blocker = task(600, None, None)
    dependent = task(300, date(2026, 10, 20), date(2026, 10, 23), assignees=(BEN,))
    tasks = [this_week, blocker, dependent]
    # Next Friday would be after the dependent's start, and this week has no room.
    linked = situation(tasks, people=(ANNA, BEN), blockers={dependent.id: [blocker.id]})
    [work] = find_conflicts(linked).undated
    assert work.suggestions == ()
    # Without the link, it's due next Friday.
    [work] = find_conflicts(situation(tasks, people=(ANNA, BEN))).undated
    assert [s.change.due_date for s in work.suggestions] == [KW43 + timedelta(days=4)]


def test_undated_work_with_room_this_week_is_due_this_friday() -> None:
    undated = task(600, None, None)
    [work] = find_conflicts(situation([undated])).undated
    assert [s.change for s in work.suggestions] == [Change(undated.id, due_date=date(2026, 10, 16))]


# --- budgets --------------------------------------------------------------------------


def test_budget_checks_compare_the_planned_work_with_whats_left() -> None:
    open_ = task(600, None, None, logged_minutes=100)
    done = task(900, None, None, open=False)
    oct_ = in_week(KW43, 1200, project=WEB)
    nov = in_week(date(2026, 11, 2), 300, project=WEB)
    units = plan([oct_, nov], {ANNA: workdays()}, [], horizon()).units
    checks = budget_checks(
        [
            Budget(ACME, 450, BudgetPeriod.TOTAL, used_minutes=100),
            Budget(WEB, 1000, BudgetPeriod.MONTHLY, used_minutes=200),
        ],
        [open_, done],
        units,
        TODAY,
    )
    assert checks == [
        # All remaining work, against what's left of it.
        BudgetCheck(ACME, BudgetPeriod.TOTAL, None, 500, 350),
        # This month against what's left of it; next month against the whole budget.
        BudgetCheck(WEB, BudgetPeriod.MONTHLY, date(2026, 10, 1), 1200, 800),
        BudgetCheck(WEB, BudgetPeriod.MONTHLY, date(2026, 11, 1), 300, 1000),
    ]
    assert [check.over for check in checks] == [True, True, False]
    # Nothing planned on a used-up budget isn't a conflict.
    assert not BudgetCheck(ACME, BudgetPeriod.TOTAL, None, 0, -60).over


def test_a_move_into_a_month_planned_over_its_budget_gets_a_note() -> None:
    full = in_week(KW43, WEEK, project=WEB)
    extra = in_week(date(2026, 10, 26), 1800)  # 26 to 30 October: no room for more
    late = in_week(KW43, 900)
    november = in_week(date(2026, 11, 2), 900)
    found = find_conflicts(
        situation(
            [full, late, extra, november],
            weeks=5,
            budgets=[Budget(ACME, 1000, BudgetPeriod.MONTHLY, used_minutes=0)],
        )
    )
    conflict = only_conflict(found.conflicts)
    [postpone] = [s for s in conflict.suggestions if s.task.id == late.id]
    # Two weeks later: 1800 in November against 1000.
    assert postpone.change.due_date == date(2026, 11, 6)
    assert postpone.budget_months == (date(2026, 11, 1),)
    assert [(check.project_id, check.month) for check in found.budgets] == [
        (ACME, date(2026, 10, 1)),
    ]


# --- changes --------------------------------------------------------------------------


def test_changes_carry_over_to_subtasks_using_the_parents_dates() -> None:
    parent = in_week(KW43, 600, assignees=(ANNA, BEN))
    uses_parents = task(60, None, None, parent_id=parent.id, parent_due_date=parent.due_date)
    own = task(60, None, date(2026, 10, 20), parent_id=parent.id, parent_due_date=parent.due_date)
    changed = apply_changes(
        [parent, uses_parents, own],
        [
            Change(parent.id, due_date=date(2026, 10, 30)),
            Change(parent.id, add=(CARLA, DORA), remove=(BEN,), open=False),
        ],
        people=(ANNA, BEN, CARLA),
    )
    moved, sub, other = changed
    assert (moved.start_date, moved.due_date, moved.open) == (KW43, date(2026, 10, 30), False)
    # Dora isn't active (any more): she's on the task but gets nothing planned.
    assert moved.assignees == (
        Assignee(ANNA, active=True),
        Assignee(CARLA, active=True),
        Assignee(DORA, active=False),
    )
    assert (sub.parent_start_date, sub.parent_due_date) == (KW43, date(2026, 10, 30))
    assert other.parent_due_date == date(2026, 10, 30)  # unused: it has its own
    assert other.due_date == date(2026, 10, 20)


def test_a_finished_parents_dates_carry_over_to_its_subtasks_too() -> None:
    # The parent is done, so it isn't planned; its open subtask still uses its dates.
    parent_id = uuid.uuid7()
    sub = task(60, None, None, parent_id=parent_id, parent_start_date=KW43, parent_due_date=KW43)
    [moved] = apply_changes(
        [sub],
        [Change(parent_id, due_date=date(2026, 10, 30)), Change(uuid.uuid7(), due_date=KW43)],
        people=(ANNA,),
    )
    assert (moved.parent_start_date, moved.parent_due_date) == (KW43, date(2026, 10, 30))


def random_situation(rnd: random.Random) -> Situation:
    """A few people (some days off or half days), tasks of all kinds (dated or not, shared,
    nobody's, a former teammate's, subtasks using their parent's dates), reservations,
    and the weeks shown starting this week or a little later."""
    people = [ANNA, BEN, CARLA][: rnd.randint(1, 3)]
    capacity = {
        person: {
            day: rnd.choice([480, 480, 480, 240, 0]) if day.weekday() < 5 else 0
            for day in workdays()
        }
        for person in people
    }
    tasks: list[PlanTask] = []
    for _ in range(rnd.randint(3, 12)):
        start = None if rnd.random() < 0.4 else KW42 + timedelta(days=rnd.randint(-10, 50))
        due = (
            None
            if rnd.random() < 0.2
            else (start or TODAY) + timedelta(days=rnd.randint(-5 if start is None else 0, 30))
        )
        assignees = rnd.sample([*people, DORA], rnd.randint(0, 2))
        tasks.append(
            replace(
                task(rnd.randint(30, 3000), start, due, project=rnd.choice([ACME, WEB])),
                logged_minutes=rnd.randint(0, 100),
                assignees=tuple(Assignee(person, active=person != DORA) for person in assignees),
            )
        )
    for parent in tasks[:2]:
        tasks.append(
            replace(
                parent,
                id=uuid.uuid7(),
                estimate_minutes=rnd.randint(30, 1500),
                start_date=None,
                due_date=None,
                parent_id=parent.id,
                parent_start_date=parent.start_date,
                parent_due_date=parent.due_date,
            )
        )
    reservations = [
        Reservation(
            rnd.choice([ACME, WEB]),
            rnd.choice([*people, None, DORA]),
            rnd.randint(60, 1200),
            starts_on := KW42 + timedelta(days=rnd.randint(0, 30)),
            starts_on + timedelta(days=rnd.randint(0, 40)),
        )
        for _ in range(rnd.randint(0, 3))
    ]
    first = KW42 + timedelta(weeks=rnd.randint(0, 2))
    shown = Horizon(first, first + timedelta(weeks=6, days=-1), TODAY, UNTIL)
    return Situation(tasks, capacity, reservations, shown)


def random_change(rnd: random.Random, situation: Situation) -> Change:
    changed = rnd.choice(list(situation.tasks))
    people = list(situation.capacity)
    day = TODAY + timedelta(days=rnd.randint(0, 40))
    match rnd.randint(0, 4):
        case 0:
            return Change(changed.id, due_date=day)
        case 1:
            return Change(
                changed.id, start_date=day, due_date=day + timedelta(days=rnd.randint(0, 14))
            )
        case 2:
            return Change(changed.id, add=(rnd.choice(people),))
        case 3:
            removed = tuple(assignee.user_id for assignee in changed.assignees[:1])
            return Change(changed.id, add=(rnd.choice(people),), remove=removed)
        case _:
            return Change(changed.id, open=False)


def test_a_changes_outcome_is_the_full_plan_with_the_change() -> None:
    # The search re-plans only the changed task (with its subtasks) and its project's
    # reservations: on random plans and changes, that must be what a full plan gives.
    rnd = random.Random(20261014)
    for _ in range(40):
        situation = random_situation(rnd)
        search = _Search(situation)
        people = tuple(situation.capacity)
        for _ in range(8):
            change = random_change(rnd, situation)
            outcome = search.outcome(change)
            full = plan(
                apply_changes(situation.tasks, [change], people),
                situation.capacity,
                situation.reservations,
                search.horizon,
            )
            planned = planned_by_week(full.units)
            assert {
                cell: minutes for cell, minutes in outcome.loads.planned.items() if minutes
            } == {cell: minutes for cell, minutes in planned.items() if minutes}
            loads = Loads(search.weeks, people, planned, search.capacity)
            assert outcome.worse == {
                (person, week)
                for week in search.weeks
                for person in search.everyone
                if loads.overflow(person, week) > search.base_overflow[(person, week)]
            }
