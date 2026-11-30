import uuid
from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from kapok.projects.schemas import ProjectName, ProjectRef
from kapok.tasks.models import TITLE_MAX, TaskStatus
from kapok.tasks.repeat import TaskRepeat
from kapok.users.schemas import UserRef

TaskTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TITLE_MAX)
]
Description = Annotated[str, Field(max_length=100_000)]
AssigneeIds = Annotated[list[uuid.UUID], Field(max_length=50)]
BlockerIds = Annotated[list[uuid.UUID], Field(max_length=100)]
EstimateMinutes = Annotated[int, Field(ge=0, le=10_000 * 60)]


class TaskCreate(BaseModel):
    project_id: uuid.UUID
    # Makes this a subtask; the parent must be a top-level task in the same project.
    parent_id: uuid.UUID | None = None
    title: TaskTitle
    description_md: Description = ""
    status: TaskStatus = TaskStatus.NOT_STARTED
    start_date: date | None = None
    due_date: date | None = None
    billable: bool | None = None
    jour_fixe: bool = False
    category_id: uuid.UUID | None = None
    estimate_minutes: EstimateMinutes | None = None
    # Top-level tasks only. The task is for the week or month of its due date; without
    # one, for the week or month of the start date or today, whichever is later, and due
    # at its end. The title gets the period at the end ("Report (KW 42)").
    repeat: TaskRepeat | None = None
    assignee_ids: AssigneeIds = []


class TaskUpdate(BaseModel):
    """Only the fields that are sent are changed. Start and due dates sent must lie in the
    years 2000 to 2099 (like on create). `assignee_ids` replaces the whole set.
    `add_blocker_ids` / `remove_blocker_ids` change the "blocked by" links one by one:
    blockers are other tasks of the same project (open or finished, not archived) and
    mustn't close a circle; archived tasks don't count for that. Links of an archived task
    stay and come back with it, except one that would then close a circle.
    `billable: null` goes back to the project's default; `estimate_minutes: null` and
    `category_id: null` clear them (a category must be one that isn't archived).
    A parent's estimate covers its subtasks': theirs together can't exceed it (also checked
    on create and when restoring a task). Where they already do (imported that way), only a
    change that takes them further over is refused.
    `repeat` makes it repeat weekly or monthly (top-level tasks; refused, even `null`, on
    a task whose series has moved on) and puts the period at the end of the title. The task
    is for the week or month of a `due_date` sent along; otherwise for the week or month of
    the start date or today, whichever is later, and due at its end. Changing the due date
    later moves neither the period nor the series. `null` stops the series."""

    title: TaskTitle | None = None
    description_md: Description | None = None
    status: TaskStatus | None = None
    start_date: date | None = None
    due_date: date | None = None
    position: float | None = None
    billable: bool | None = None
    jour_fixe: bool | None = None
    category_id: uuid.UUID | None = None
    estimate_minutes: EstimateMinutes | None = None
    repeat: TaskRepeat | None = None
    assignee_ids: AssigneeIds | None = None
    add_blocker_ids: BlockerIds = []
    remove_blocker_ids: BlockerIds = []
    archived: bool | None = None


class TaskMove(BaseModel):
    """Moves the task to `project_id`, as a subtask of `parent_id` (a top-level task of
    that project that isn't archived) or, without it, as a top-level task; either way at
    the end. Only a task without subtasks (archived ones count) and without a repeat rule
    can become a subtask, and the new parent's estimate must still cover its subtasks'
    (as on create). Moving to another project takes the subtasks along: each gets a new
    key there (the old one isn't handed out again), the "blocked by" links to tasks left
    behind go, `jour_fixe` is switched off, and the comments go along. Time in invoiced
    (locked) months of either customer refuses it (409). Archived tasks, templates and
    archived projects can't be moved from or to."""

    project_id: uuid.UUID
    parent_id: uuid.UUID | None = None


class TaskBulkUpdate(BaseModel):
    """The same change for several tasks, all or nothing. Only the fields that are sent
    are changed: `start_date: null` / `due_date: null` clear them, `billable: null` goes
    back to the project's default. Assignees are added or removed, keeping each task's
    others."""

    task_ids: Annotated[list[uuid.UUID], Field(min_length=1, max_length=200)]
    status: TaskStatus | None = None
    start_date: date | None = None
    due_date: date | None = None
    billable: bool | None = None
    category_id: uuid.UUID | None = None
    add_assignee_ids: AssigneeIds = []
    remove_assignee_ids: AssigneeIds = []


class TaskRef(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    title: str


class TaskLink(TaskRef):
    """Another task in a "blocked by" link, with its status (open blockers block)."""

    status: TaskStatus


class TaskRead(TaskRef):
    project: ProjectRef
    parent: TaskRef | None
    description_md: str
    status: TaskStatus
    start_date: date | None
    due_date: date | None
    position: float
    billable: bool | None
    billable_effective: bool
    # Offered when booking a jour fixe (see the time entries' jour fixe booking).
    jour_fixe: bool
    # What kind of work (GET /api/categories has the names); never shown to customers.
    category_id: uuid.UUID | None
    assignees: list[UserRef]
    # The tasks this one waits on (not archived).
    blocked_by: list[TaskLink]
    subtask_count: int
    subtask_done_count: int
    # The task's own estimate. A parent's covers its subtasks', which split it up; the
    # total is the parent's, or without one its active subtasks' added up.
    estimate_minutes: int | None
    estimate_total_minutes: int | None
    # The active subtasks' estimates added up (0 without any).
    subtask_estimate_minutes: int
    logged_minutes: int
    # Including the subtasks' time.
    logged_total_minutes: int
    # Only the newest task of a series keeps the rule.
    repeat: TaskRepeat | None
    # The task the series continues in, once it exists.
    repeat_next: TaskRef | None
    # For the newest task of a series: the next task's due date and when it appears.
    # Empty while the task, its project or its customer is archived (the series pauses).
    repeat_next_due: date | None
    repeat_next_on: date | None
    created_by_id: uuid.UUID
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime


class TaskDetailRead(TaskRead):
    """One task with what only its own page shows: the tasks waiting on it (not archived)."""

    blocks: list[TaskLink]


class TaskFromTemplate(BaseModel):
    """Copies into a project, at the end of its list, either one of a template's top-level
    tasks (`template_task_id`) or all of them (`template_id`), with their subtasks. With
    `start_date`, the dates keep their distance from the earliest copied date; without,
    the copies have no dates."""

    template_task_id: uuid.UUID | None = None
    template_id: uuid.UUID | None = None
    project_id: uuid.UUID
    start_date: date | None = None


class TaskToTemplate(BaseModel):
    """Copies the task with its subtasks, dates unchanged, to the end of a template: an
    existing one (`template_id`) or a new one (`template_name`)."""

    template_id: uuid.UUID | None = None
    template_name: ProjectName | None = None
