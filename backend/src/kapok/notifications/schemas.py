import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict

from kapok.comments.models import ReactionEmoji
from kapok.notifications.kinds import NotificationKind
from kapok.projects.schemas import ProjectRef
from kapok.tasks.models import TaskStatus
from kapok.tasks.schemas import TaskRef
from kapok.users.schemas import UserRef


class NotificationComment(BaseModel):
    id: uuid.UUID
    # The start of the comment, as written (Markdown), for a preview.
    excerpt: str


class NotificationBudget(BaseModel):
    """A project's budget reached a threshold. The forecast is the project's now (see
    ProjectRead), worked out when the notification is read."""

    # 80 (%), or 100: used up.
    threshold: int
    budget_minutes: int
    # A monthly budget's month (its 1st); empty for a total budget.
    month: date | None
    # The day the budget likely runs out at the current pace (a total one: none once it's
    # used up; a monthly one: only if before the month's end).
    runs_out_on: date | None
    # A monthly budget: the month's likely usage by its last day.
    forecast_minutes: int | None


class NotificationPlan(BaseModel):
    """The conflicts in a week's plan, as they were when the notification came."""

    # The week (its Monday).
    week: date
    # Your own week, when it's planned above your capacity.
    planned_minutes: int | None
    capacity_minutes: int | None
    # For admins: all conflicts in the plan that week, work nobody has included.
    conflict_count: int | None


class NotificationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: NotificationKind
    actor: UserRef | None
    # Empty only for the plan's conflicts.
    project: ProjectRef | None
    # Empty for a mention in the project chat, a budget and the plan's conflicts.
    task: TaskRef | None
    comment: NotificationComment | None
    status: TaskStatus | None
    # A reaction: which one.
    reaction: ReactionEmoji | None
    due_date: date | None
    budget: NotificationBudget | None
    plan: NotificationPlan | None
    read_at: datetime | None
    created_at: datetime


class NotificationUpdate(BaseModel):
    read: bool


class UnreadNotificationCount(BaseModel):
    count: int
