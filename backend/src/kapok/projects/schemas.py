import uuid
from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from kapok.customers.schemas import RateCents
from kapok.projects.budget import BudgetPeriod
from kapok.projects.models import ProjectColor
from kapok.users.schemas import UserRef

ProjectName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


BudgetMinutes = Annotated[int, Field(ge=0, le=1_000_000 * 60)]
# A GitHub repository as "owner/name", in lower case (GitHub ignores case).
GithubRepo = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        to_lower=True,
        max_length=200,
        pattern=r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$",
    ),
]
GithubRepos = Annotated[list[GithubRepo], Field(max_length=20)]


class ProjectCreate(BaseModel):
    """The key is derived from the name (see `service.key_from_name`). A template has no
    customer and no billing settings (they're ignored); every other project needs a customer."""

    customer_id: uuid.UUID | None = None
    is_template: bool = False
    name: ProjectName
    # Empty: the color fewest active projects have.
    color: ProjectColor | None = None
    billable_default: bool = True
    hourly_rate_cents: RateCents | None = None
    budget_minutes: BudgetMinutes | None = None
    budget_period: BudgetPeriod = BudgetPeriod.TOTAL
    # Who is responsible for it: active teammates.
    owner_ids: list[uuid.UUID] = []
    # Repositories whose new issues become tasks here (none for templates).
    github_repos: GithubRepos = []


class ProjectUpdate(BaseModel):
    """Only the fields that are sent are changed. The key never changes, so links stay valid.
    A project stays a template or not; templates ignore customer, rate and budget."""

    customer_id: uuid.UUID | None = None
    name: ProjectName | None = None
    color: ProjectColor | None = None
    billable_default: bool | None = None
    hourly_rate_cents: RateCents | None = None
    budget_minutes: BudgetMinutes | None = None
    budget_period: BudgetPeriod | None = None
    # Sent: replaces the owners ([] removes them all).
    owner_ids: list[uuid.UUID] | None = None
    # Sent: replaces them ([] removes them all). 409 `project_github_repo_taken` when
    # another project has one of them.
    github_repos: GithubRepos | None = None
    archived: bool | None = None


class CustomerRef(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    # Its logo ("/api/files/…"), shown next to the name; not filled everywhere (reports).
    logo_url: str | None = None


class ProjectRef(BaseModel):
    """A project as shown next to other data (e.g. on a task)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    name: str
    color: ProjectColor
    is_template: bool


class ProjectRead(ProjectRef):
    # Empty for templates.
    customer: CustomerRef | None
    # By name.
    owners: list[UserRef]
    billable_default: bool
    hourly_rate_cents: int | None
    effective_hourly_rate_cents: int | None
    budget_minutes: int | None
    budget_period: BudgetPeriod
    # Time against the budget: all time, or this month's (Europe/Berlin) for a monthly
    # budget; billable or not, also on archived tasks. The value counts billable time.
    budget_used_minutes: int
    budget_used_value_cents: int
    # The month counted for a monthly budget (its first day), so the page names the
    # month the server counted rather than the browser's; empty for a total budget.
    budget_month: date | None
    # Where the pace of the last 28 days (today left out) takes the budget: the day it's
    # likely used up, and for a monthly budget the month's likely usage by its last day
    # (then a run-out day only if that goes over). Empty without a budget or recent time,
    # for a used-up total budget and for archived projects (see budget.py).
    budget_runs_out_on: date | None
    budget_forecast_minutes: int | None
    # Sum of the active tasks' estimates; empty if none.
    estimate_minutes: int | None
    # All time ever logged on the project.
    logged_minutes: int
    # "owner/name": new issues there become tasks of this project.
    github_repos: list[str]
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ProjectFromTemplate(BaseModel):
    """A new project with copies of a template's tasks and subtasks. With `start_date`,
    every date keeps its distance from the template's earliest date; without, the copies
    have no dates."""

    template_id: uuid.UUID
    customer_id: uuid.UUID
    name: ProjectName
    color: ProjectColor | None = None
    start_date: date | None = None


class ProjectToTemplate(BaseModel):
    """A new template with copies of the project's tasks and subtasks, dates unchanged."""

    name: ProjectName
