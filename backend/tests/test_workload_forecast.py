"""The due-date forecast on plain data: no database, no app."""

import uuid
from collections.abc import Iterable, Sequence
from dataclasses import replace
from datetime import date, timedelta
from typing import Any

from kapok.tasks.repeat import TaskRepeat
from kapok.workload.engine import Assignee, Capacity, Horizon, PlanTask, Reservation
from kapok.workload.forecast import Forecast, TaskFinish, forecast

TODAY = date(2026, 10, 14)  # a Wednesday in KW 42
THU, FRI = date(2026, 10, 15), date(2026, 10, 16)
MON, TUE = date(2026, 10, 19), date(2026, 10, 20)
HORIZON = Horizon(first=TODAY, last=date(2026, 12, 31), today=TODAY, until=date(2026, 12, 31))
ANNA, BEN = uuid.uuid7(), uuid.uuid7()
ACME, WEB = uuid.uuid7(), uuid.uuid7()


def workdays(minutes: int = 480, **changed: int) -> dict[date, int]:
    """Monday to Friday `minutes` a day from today to the end of the horizon; `changed`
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
    estimate: int | None = 480,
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


def run(
    tasks: Iterable[PlanTask],
    capacity: Capacity | None = None,
    reservations: Sequence[Reservation] = (),
    horizon: Horizon = HORIZON,
) -> Forecast:
    return forecast(
        tasks, {ANNA: workdays()} if capacity is None else capacity, reservations, horizon
    )


def finishes(result: Forecast) -> dict[uuid.UUID, tuple[date | None, bool]]:
    """Each task's finish and whether it's at risk."""
    return {finish.task_id: (finish.finishes_on, finish.at_risk) for finish in result.tasks}


# --- order ----------------------------------------------------------------------------


def test_the_earliest_due_date_is_worked_first() -> None:
    later = task(900, due_date=FRI)
    sooner = task(600, due_date=THU)
    result = run([later, sooner])
    # Sooner: Wednesday and two hours on Thursday. Later: the rest of Thursday, Friday
    # and an hour on Monday, after its due date.
    assert finishes(result) == {later.id: (MON, True), sooner.id: (THU, False)}
    assert result.tasks == [
        TaskFinish(later.id, ACME, FRI, MON, at_risk=True),
        TaskFinish(sooner.id, ACME, THU, THU, at_risk=False),
    ]


def test_a_task_isnt_worked_before_its_start_date() -> None:
    friday = task(300, start_date=FRI, due_date=FRI)
    anytime = task(900, due_date=date(2026, 10, 23))
    # Starts after it's due: it can't make it.
    too_late = task(60, start_date=MON, due_date=FRI, project=WEB)
    result = run([friday, anytime, too_late])
    # Friday's task leaves Wednesday and Thursday to the one due later.
    assert finishes(result) == {
        friday.id: (FRI, False),
        anytime.id: (THU, False),
        too_late.id: (MON, True),
    }


def test_holidays_and_absences_have_no_time() -> None:
    work = task(960, due_date=FRI)
    assert finishes(run([work], {ANNA: workdays(d2026_10_15=0)})) == {work.id: (FRI, False)}
    # Half of Friday off too: the last two hours move to Monday.
    off = workdays(d2026_10_15=0, d2026_10_16=240)
    assert finishes(run([work], {ANNA: off})) == {work.id: (MON, True)}


def test_logged_time_counts_against_the_estimate() -> None:
    work = task(1300, logged_minutes=300, due_date=THU)
    assert finishes(run([work])) == {work.id: (FRI, True)}
    # Nothing left: nothing to forecast.
    assert run([task(300, logged_minutes=300, due_date=FRI)]).tasks == []


# --- people ---------------------------------------------------------------------------


def test_several_assignees_split_it_and_it_is_done_when_the_last_is() -> None:
    shared = task(960, assignees=(ANNA, BEN), due_date=THU)
    bens = task(480, assignees=(BEN,), due_date=TODAY)
    result = run([shared, bens], {ANNA: workdays(), BEN: workdays()})
    # Anna does her half on Wednesday; Ben has his own task first, so Thursday.
    assert finishes(result) == {shared.id: (THU, False), bens.id: (TODAY, False)}

    # Ben's overdue task comes first: his half is late.
    late = task(960, assignees=(ANNA, BEN), due_date=TODAY)
    overdue = task(480, assignees=(BEN,), due_date=date(2026, 10, 13))
    result = run([late, overdue], {ANNA: workdays(), BEN: workdays()})
    assert finishes(result)[late.id] == (THU, True)


def test_work_nobody_has_gets_what_the_peoples_own_work_leaves() -> None:
    annas = task(1440, due_date=date(2026, 10, 23))  # fills her Wednesday to Friday
    nobody = task(960, assignees=(), due_date=THU)
    more = task(1200, assignees=(), due_date=FRI)
    result = run([nobody, more, annas], {ANNA: workdays(), BEN: workdays()})
    # Ben's Wednesday and Thursday, then his Friday and Monday: too late.
    assert finishes(result) == {
        annas.id: (FRI, False),
        nobody.id: (THU, False),
        more.id: (MON, True),
    }


def test_someone_without_capacity_gets_nothing_done() -> None:
    work = task(60, assignees=(BEN,), due_date=FRI)
    result = run([work], {ANNA: workdays(), BEN: {}})
    assert finishes(result) == {work.id: (None, True)}
    assert result.projects == {ACME: None}


# --- undated and overdue --------------------------------------------------------------


def test_work_without_a_due_date_comes_last_and_is_never_at_risk() -> None:
    undated = task(480)
    dated = task(480, due_date=THU)
    nobodys = task(480, assignees=(), due_date=THU)
    result = run([undated, dated, nobodys])
    # Anna's dated task, then nobody's (all hers too), then her undated one.
    assert finishes(result) == {
        undated.id: (FRI, False),
        dated.id: (TODAY, False),
        nobodys.id: (THU, False),
    }
    # Undated work nobody has comes after everyone's undated work.
    nobody_undated = task(480, assignees=())
    assert finishes(run([nobody_undated, undated]))[nobody_undated.id] == (THU, False)


def test_overdue_work_comes_first_and_is_not_also_at_risk() -> None:
    overdue = task(600, due_date=date(2026, 10, 9))
    due = task(480, due_date=THU)
    result = run([due, overdue])
    assert finishes(result) == {overdue.id: (THU, False), due.id: (FRI, True)}


# --- reservations ---------------------------------------------------------------------


def reservation(
    minutes_per_week: int, person: uuid.UUID | None = ANNA, project: uuid.UUID = ACME
) -> Reservation:
    """For this week (from today: Wednesday to Friday, three fifths of it)."""
    return Reservation(project, person, minutes_per_week, date(2026, 10, 12), date(2026, 10, 18))


def test_a_reservation_no_task_covers_takes_its_time_first() -> None:
    # 1200 a week: 720 of Wednesday to Friday, 240 a day.
    small = task(480, due_date=THU, project=WEB)
    big = task(720, due_date=THU, project=WEB)
    assert finishes(run([small], reservations=[reservation(1200)])) == {small.id: (THU, False)}
    assert finishes(run([big], reservations=[reservation(1200)])) == {big.id: (FRI, True)}


def test_a_reservation_the_tasks_cover_takes_nothing_more() -> None:
    # Her ACME task fills the reservation; with the WEB task the week is just full.
    acme = task(720, due_date=FRI)
    web = task(720, due_date=FRI, project=WEB)
    result = run([acme, web], reservations=[reservation(1200)])
    assert finishes(result) == {acme.id: (THU, False), web.id: (FRI, False)}


def test_someones_reservation_comes_before_work_nobody_has() -> None:
    team = {ANNA: workdays(), BEN: workdays()}
    annas = task(1440, due_date=FRI, project=WEB)
    nobody = task(900, assignees=(), due_date=THU, project=WEB)
    assert finishes(run([annas, nobody], team)) == {
        annas.id: (FRI, False),
        nobody.id: (THU, False),
    }
    # Someone's 1440 (of ACME's, no task covers them) take all Ben has from Wednesday to
    # Friday, after Anna's own work.
    result = run([annas, nobody], team, [reservation(2400, person=None)])
    assert finishes(result) == {annas.id: (FRI, False), nobody.id: (MON, True)}


# --- repeating tasks ------------------------------------------------------------------


def test_projected_repeats_take_time_but_arent_forecast() -> None:
    # A full week every week: next week's task fills next week.
    weekly = task(
        2400,
        open=False,
        due_date=date(2026, 10, 18),
        repeat=TaskRepeat.WEEKLY,
        repeat_period=date(2026, 10, 12),
        project=WEB,
    )
    work = task(480, start_date=MON, due_date=date(2026, 10, 30))
    result = run([weekly, work])
    assert finishes(result) == {work.id: (date(2026, 10, 26), False)}
    assert result.projects == {ACME: date(2026, 10, 26)}


def test_the_current_task_of_a_series_is_a_task() -> None:
    weekly = task(
        1800,
        due_date=date(2026, 10, 18),
        repeat=TaskRepeat.WEEKLY,
        repeat_period=date(2026, 10, 12),
    )
    # 1440 this week: due Sunday, done next Monday. Next week's isn't forecast.
    result = run([weekly])
    assert finishes(result) == {weekly.id: (MON, True)}


# --- projects and the end of the fill -------------------------------------------------


def test_a_project_is_done_when_its_last_task_is_undated_ones_included() -> None:
    result = run(
        [
            task(480, due_date=THU),
            task(480),
            task(480, due_date=TODAY, project=WEB),
            task(None, due_date=date(2026, 12, 1), project=WEB),  # no estimate: not counted
        ]
    )
    assert result.projects == {ACME: FRI, WEB: TODAY}


def test_the_fill_ends_at_the_horizon() -> None:
    short = Horizon(first=TODAY, last=TUE, today=TODAY, until=TUE)
    # Wednesday to Tuesday: five working days.
    due_inside = task(2500, due_date=FRI)
    due_after = task(10, due_date=date(2026, 10, 23), project=WEB)
    result = run([due_inside, due_after], horizon=short)
    # Not done by the end: no date. Due after the end, it may still make it.
    assert finishes(result) == {due_inside.id: (None, True), due_after.id: (None, False)}
    assert result.projects == {ACME: None, WEB: None}
