import uuid
from datetime import date, datetime

from pydantic import BaseModel

from kapok.projects.budget import BudgetPeriod
from kapok.projects.schemas import CustomerRef, ProjectRef
from kapok.tasks.models import TaskStatus
from kapok.tasks.schemas import TaskRef
from kapok.time_entries.schemas import TimeEntryTaskRef
from kapok.users.schemas import UserRef


class TimeTotals(BaseModel):
    total_minutes: int
    billable_minutes: int
    # Billable minutes times the rate saved on each entry, rounded to whole cents.
    billable_value_cents: int
    # Billable time on entries saved without a rate: missing from the value above.
    unrated_billable_minutes: int
    # Admins only (empty for everyone else): what all the time cost internally, billable
    # or not (minutes times each person's cost rate valid that day), and the time of
    # people without a cost rate yet, missing from that cost.
    cost_cents: int | None = None
    uncosted_minutes: int | None = None


class CustomerTime(TimeTotals):
    customer: CustomerRef


class ProjectTime(TimeTotals):
    project: ProjectRef
    customer: CustomerRef
    budget_minutes: int | None
    budget_period: BudgetPeriod
    # Time against the budget regardless of the report's filters: all time, or for a
    # monthly budget the month of the report's end date, at the latest the current one
    # (budget_month, its first day).
    budget_used_minutes: int
    budget_month: date | None
    # All time ever logged on the project (for the estimate), regardless of the filters.
    logged_minutes: int
    # Sum of the task estimates (see ProjectRead); empty if none.
    estimate_minutes: int | None


class ProjectEstimate(BaseModel):
    project: ProjectRef
    customer: CustomerRef
    estimate_minutes: int
    # The part of the estimate on tasks that aren't billable: work done without billing it.
    non_billable_estimate_minutes: int
    # All time ever logged on the project, by anyone.
    logged_minutes: int


class UserTime(TimeTotals):
    user: UserRef


class UserWeekTime(BaseModel):
    user_id: uuid.UUID
    # The Monday the week starts on.
    week_start: date
    total_minutes: int
    billable_minutes: int


class TimeReport(BaseModel):
    """Stopped, non-archived entries in the date range; running timers don't count yet."""

    totals: TimeTotals
    by_customer: list[CustomerTime]
    by_project: list[ProjectTime]
    by_user: list[UserTime]
    by_user_week: list[UserWeekTime]
    # Active projects with an estimate, also without time in the range. Only the
    # project and customer filters apply: an estimate covers the whole project.
    estimates: list[ProjectEstimate]


class TaskPersonTime(BaseModel):
    user: UserRef
    total_minutes: int


class TaskTime(TimeTotals):
    """A task with time in the range; a subtask is a task of its own (its time in the
    range doesn't count for the parent)."""

    task: TimeEntryTaskRef
    project: ProjectRef
    customer: CustomerRef
    status: TaskStatus
    # The estimate and all time ever logged, by anyone, regardless of the filters; like on
    # the task page, a parent's include its active subtasks' (see TaskRead).
    estimate_total_minutes: int | None
    logged_total_minutes: int
    # The last day with time in the range.
    last_work_date: date
    # Who logged the time in the range, most time first.
    people: list[TaskPersonTime]


class EstimateAccuracy(BaseModel):
    """How long finished tasks took against their estimates."""

    # Median over the tasks of the time logged on each ÷ its estimate: 1.3 means the
    # typical task took 30 % longer than estimated.
    median_ratio: float
    task_count: int
    # Of those, tasks without any logged time (ratio 0); they count like any other.
    unlogged_count: int


class UserEstimateAccuracy(EstimateAccuracy):
    user: UserRef


class ProjectEstimateAccuracy(EstimateAccuracy):
    project: ProjectRef
    customer: CustomerRef


class EstimateAccuracyReport(BaseModel):
    """Tasks that are done (not closed), have an estimate and were finished in the date
    range: the day of their last change to done (created as done: the day they were
    created; finished before tasks had a history: the day of their last change). Each
    task counts with its own estimate and the time logged on it by anyone; a parent's
    estimate covers its subtasks, so their time counts for it too (and estimated subtasks
    count on their own as well). A task counts for each of its assignees."""

    # Empty when no task counts.
    overall: EstimateAccuracy | None
    by_user: list[UserEstimateAccuracy]
    by_project: list[ProjectEstimateAccuracy]


class PausedTask(BaseModel):
    task: TaskRef
    project: ProjectRef
    # When it was last set to paused.
    paused_since: datetime
    assignees: list[UserRef]


class PausedCustomer(BaseModel):
    customer: CustomerRef
    # Longest paused first.
    tasks: list[PausedTask]
