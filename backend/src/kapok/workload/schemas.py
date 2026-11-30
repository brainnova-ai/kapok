import uuid
from datetime import date
from typing import Annotated

from pydantic import BaseModel, Field

from kapok.projects.budget import BudgetPeriod
from kapok.projects.schemas import CustomerRef, ProjectRef
from kapok.tasks.schemas import TaskBulkUpdate, TaskRef
from kapok.users.schemas import UserRef
from kapok.workload.conflicts import WorkloadMove, WorkloadResult
from kapok.workload.engine import WorkloadFlag, WorkloadSource


class WorkloadUnit(BaseModel):
    """Planned minutes of one project, task and person in one segment of the horizon: a
    week (its Monday), or the part of it in one month (that month's first day) where a
    month begins in it. Adding them up by week or by month gives both views."""

    source: WorkloadSource
    project_id: uuid.UUID
    # Empty for a reservation.
    task_id: uuid.UUID | None
    # Empty: nobody yet ("Nicht zugewiesen").
    person_id: uuid.UUID | None
    # Both empty for work without a due date ("Ohne Fälligkeit").
    week: date | None
    month: date | None
    # A reservation's unit: what the tasks leave uncovered of `reserved_minutes`.
    minutes: int
    reserved_minutes: int | None
    flags: list[WorkloadFlag]


class WorkloadCapacity(BaseModel):
    """A person's capacity in one segment, from today on."""

    person_id: uuid.UUID
    week: date
    month: date
    minutes: int


class WorkloadPerson(BaseModel):
    user: UserRef
    has_schedule: bool
    # Open tasks assigned to them without an estimate (see Workload).
    unestimated_count: int


class WorkloadProject(ProjectRef):
    customer: CustomerRef | None


class ForecastTask(BaseModel):
    """An open task that won't be done by its due date, by the forecast."""

    task: TaskRef
    due_date: date
    # When its last share would be done; empty: not by `until`.
    finishes_on: date | None


class ForecastProject(BaseModel):
    project_id: uuid.UUID
    # When its last open task with work left would be done; empty: not by `until`.
    finishes_on: date | None


class WorkloadForecast(BaseModel):
    """Everyone's capacity filled from `today` to `until`, in due-date order: the tasks
    at risk of missing their due date (by due date), and when each project with open
    estimated work would be done."""

    today: date
    until: date
    at_risk: list[ForecastTask]
    projects: list[ForecastProject]


class WorkloadCell(BaseModel):
    """A person's week: their planned minutes and capacity. Without a person (nobody's
    row): the minutes nobody has yet and the team's free capacity."""

    person_id: uuid.UUID | None
    week: date
    minutes: int
    capacity_minutes: int


class WorkloadItem(BaseModel):
    """A task's (or reservation's) minutes in a conflict's week, or without a due date."""

    source: WorkloadSource
    project_id: uuid.UUID
    task_id: uuid.UUID | None
    minutes: int
    flags: list[WorkloadFlag]
    # Reservations and repeats that don't exist yet can't be moved.
    movable: bool


class WorkloadSuggestion(BaseModel):
    """One task changed (dates, or who works on it) so a conflict shrinks or goes away,
    and no other week gets over-planned. `patch` applies it: the body for PATCH
    /api/tasks, with only the fields it changes."""

    move: WorkloadMove
    task_id: uuid.UUID
    project_id: uuid.UUID
    # The dates the task goes by (a subtask without its own: its parent's), before and
    # after (the same if they don't change).
    start_date: date | None
    due_date: date | None
    new_start_date: date | None
    new_due_date: date | None
    # Who joins the task (also when taking it over), and who leaves it.
    added_person_id: uuid.UUID | None
    removed_person_id: uuid.UUID | None
    # The whole overflow goes away, it shrinks, or (an assignment) the work is shared out
    # and the overflow stays. For work without a due date: resolves (it fits).
    result: WorkloadResult
    # After the change, by week: the conflict's cell and where most of the work goes.
    cells: list[WorkloadCell]
    # Months it lands in whose monthly budget the plan goes over.
    budget_months: list[date]
    patch: TaskBulkUpdate


class WorkloadConflict(BaseModel):
    """A person's week planned above their capacity; without a person, a week whose
    unassigned work is more than the team's free capacity."""

    person_id: uuid.UUID | None
    week: date
    minutes: int
    capacity_minutes: int
    overflow_minutes: int
    # By how movable they are: latest due date first, then smallest share; overdue and
    # blocked tasks after them, reservations and future repeats last.
    items: list[WorkloadItem]
    # At most three, smallest change first.
    suggestions: list[WorkloadSuggestion]


class UndatedWork(BaseModel):
    """A person's (or nobody's) work without a due date, with due dates it fits by."""

    person_id: uuid.UUID | None
    minutes: int
    items: list[WorkloadItem]
    suggestions: list[WorkloadSuggestion]


class BudgetPlan(BaseModel):
    """A project's planned work against what's left of its budget: for a total budget the
    remaining work of all its open tasks, for a monthly one the month's planned work."""

    project_id: uuid.UUID
    period: BudgetPeriod
    # A monthly budget's month (its first day).
    month: date | None
    planned_minutes: int
    # Below 0 once the budget is used up.
    left_minutes: int


class WorkloadConflicts(BaseModel):
    """The plan's conflicts in the weeks from `date_from` to `date_to`, by week and
    person, with suggestions; the budgets it goes over (nothing to suggest but checking
    the estimates); and the work without a due date, with due dates that fit."""

    date_from: date
    date_to: date
    today: date
    conflicts: list[WorkloadConflict]
    budgets: list[BudgetPlan]
    undated: list[UndatedWork]
    # The tasks the conflicts and suggestions name.
    tasks: list[TaskRef]


class Workload(BaseModel):
    """The plan for the weeks from `date_from` to `date_to`: the units of demand, everyone
    active and their capacity, and the projects and tasks the units point to. Days before
    `today` get nothing."""

    date_from: date
    date_to: date
    today: date
    people: list[WorkloadPerson]
    # Every project with remaining work or a unit, also outside the weeks shown.
    projects: list[WorkloadProject]
    tasks: list[TaskRef]
    units: list[WorkloadUnit]
    capacity: list[WorkloadCapacity]
    # Open tasks without an estimate (neither their own nor their subtasks'): how many have
    # no active assignee, and all of them, by key. (Those with remaining work but no due
    # date are the tasks of the units without a week.)
    unassigned_unestimated_count: int
    unestimated_tasks: list[TaskRef]
    # The conflicts in the weeks as GET /api/workload/conflicts finds them, but without
    # suggestions (finding those takes the time), and the budgets the plan goes over: for
    # the count and the red cells while the conflicts aren't open.
    conflicts: list[WorkloadConflict]
    budgets: list[BudgetPlan]


class WorkloadPreview(BaseModel):
    """The plan as it would be with these bulk changes made (nothing is saved)."""

    date_from: date
    weeks: Annotated[int, Field(ge=1)] = 8
    patches: Annotated[list[TaskBulkUpdate], Field(max_length=50)]


class DayPlanWork(BaseModel):
    """Minutes on one task on one day, in the order the day plan works through them."""

    task_id: uuid.UUID
    project_id: uuid.UUID
    minutes: int
    due_date: date | None
    # Begun on an earlier day of the plan / goes on on a later one (or after its end).
    continued: bool
    continues: bool
    flags: list[WorkloadFlag]


class DayPlanDay(BaseModel):
    date: date
    # From the weekly hours, without holidays and absences.
    capacity_minutes: int
    # What the person's calendar appointments take (today: those still ahead).
    appointment_minutes: int
    logged_minutes: int
    # Empty before today.
    work: list[DayPlanWork]


class DayPlanPerson(BaseModel):
    user: UserRef
    has_schedule: bool
    # Whether the appointments are counted (calendar connected and read).
    calendar: bool
    days: list[DayPlanDay]
    # Open tasks of theirs the plan can't place: without an estimate, or work left but no
    # due date ("nicht planbar (Schätzung/Fälligkeit fehlt)").
    unplannable: list[TaskRef]


class DayPlan(BaseModel):
    """Which tasks each person works on which day (see workload/days.py): their capacity
    without appointments (today also without what's logged already) filled from today on,
    earliest due date first."""

    today: date
    date_from: date
    date_to: date
    people: list[DayPlanPerson]
    tasks: list[TaskRef]
    projects: list[WorkloadProject]
