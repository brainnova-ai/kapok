import uuid
from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    Double,
    Enum,
    ForeignKey,
    Index,
    String,
    Table,
    Text,
    UniqueConstraint,
    Uuid,
    and_,
    false,
    func,
    literal,
)
from sqlalchemy.orm import Mapped, foreign, mapped_column, query_expression, relationship, remote

from kapok.dates import local_today
from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.db.search import task_document
from kapok.projects.models import Project
from kapok.tasks.repeat import TaskRepeat, next_task_period, period_end
from kapok.users.models import User, enum_values


class TaskStatus(StrEnum):
    NOT_STARTED = "not_started"
    IN_PROGRESS = "in_progress"
    # Work stopped for now (waiting on the customer, an internal answer or simply later);
    # still open.
    PAUSED = "paused"
    DONE = "done"
    CLOSED = "closed"


OPEN_STATUSES = (TaskStatus.NOT_STARTED, TaskStatus.IN_PROGRESS, TaskStatus.PAUSED)
# The column's length; also the API's limit (TaskTitle) and the cut for periods in names.
TITLE_MAX = 500

task_assignees = Table(
    "task_assignees",
    Base.metadata,
    Column("task_id", Uuid(), ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True),
    # Indexed for "my tasks"; the primary key already covers lookups by task.
    Column("user_id", Uuid(), ForeignKey("users.id"), primary_key=True, index=True),
    # When the person got the task (Meine Arbeit's "new for me").
    Column("assigned_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
)

# "Blocked by": the task can only really start or finish once its blocker is finished.
# Both in the same project, no cycles (enforced in the service).
task_blockers = Table(
    "task_blockers",
    Base.metadata,
    Column("task_id", Uuid(), ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True),
    # Indexed for the reverse direction (what a task blocks).
    Column(
        "blocker_id",
        Uuid(),
        ForeignKey("tasks.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    ),
    CheckConstraint("task_id <> blocker_id", name="not_own_blocker"),
)


class Task(IdMixin, TimestampMixin, Base):
    __tablename__ = "tasks"

    # active_history: billing/guard.py checks both customers' locked months on a move.
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id"), index=True, active_history=True
    )
    # Set for subtasks; only one level deep (enforced in the service).
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tasks.id"), index=True)
    # Per-project counter: project key + number = readable id (ACME-42).
    number: Mapped[int]
    title: Mapped[str] = mapped_column(String(TITLE_MAX))
    description_md: Mapped[str] = mapped_column(Text, default="", server_default="")
    status: Mapped[TaskStatus] = mapped_column(
        Enum(TaskStatus, name="task_status", values_callable=enum_values),
        default=TaskStatus.NOT_STARTED,
        server_default=TaskStatus.NOT_STARTED.value,
    )
    start_date: Mapped[date | None]
    due_date: Mapped[date | None]
    # Manual order (list and board); new tasks go last, moves take the neighbours' midpoint.
    position: Mapped[float] = mapped_column(Double)
    # Empty = inherit the project's billable_default.
    billable: Mapped[bool | None]
    # Takes the time of a jour fixe (meeting) split across projects: every project gets
    # one such task ("Jour fixe"), and any other can be switched on (e.g. a retainer).
    jour_fixe: Mapped[bool] = mapped_column(default=False, server_default=false())
    # What kind of work (categories/), apart from billable; none is fine.
    category_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("categories.id"), index=True)
    # Planned effort in minutes. A parent's covers the whole task (usually what was sold):
    # its subtasks' estimates split it up and together can't exceed it (enforced in the
    # service). See estimate_total_minutes.
    estimate_minutes: Mapped[int | None]
    # Repeats weekly or monthly (top-level tasks; see repeat.py). Only the newest task of
    # a series holds the rule and its period (the week's Monday or the month's 1st), which
    # set the schedule and the name, not the editable due date. Once the next task exists,
    # repeat_next_id points to it and the rule moves there.
    repeat: Mapped[TaskRepeat | None] = mapped_column(
        Enum(TaskRepeat, name="task_repeat", values_callable=enum_values)
    )
    repeat_period: Mapped[date | None]
    repeat_next_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="SET NULL"), index=True
    )
    created_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    archived_at: Mapped[datetime | None]

    project: Mapped[Project] = relationship(lazy="raise_on_sql")
    parent: Mapped[Task | None] = relationship(
        remote_side="Task.id", foreign_keys=[parent_id], lazy="raise_on_sql"
    )
    repeat_next: Mapped[Task | None] = relationship(
        remote_side="Task.id", foreign_keys=[repeat_next_id], lazy="raise_on_sql"
    )
    active_subtasks: Mapped[list[Task]] = relationship(
        # Self-referential, so remote() marks which side of the join is the subtask.
        primaryjoin=lambda: and_(
            Task.id == remote(foreign(Task.parent_id)), remote(Task.archived_at).is_(None)
        ),
        order_by=lambda: Task.position,
        viewonly=True,
        lazy="raise_on_sql",
    )
    assignees: Mapped[list[User]] = relationship(
        secondary=task_assignees, order_by=User.name, lazy="raise_on_sql"
    )
    # Including archived ones, so their links survive a restore; see blocked_by.
    blockers: Mapped[list[Task]] = relationship(
        secondary=task_blockers,
        primaryjoin=lambda: Task.id == task_blockers.c.task_id,
        secondaryjoin=lambda: Task.id == task_blockers.c.blocker_id,
        lazy="raise_on_sql",
    )
    blocking: Mapped[list[Task]] = relationship(
        secondary=task_blockers,
        primaryjoin=lambda: Task.id == task_blockers.c.blocker_id,
        secondaryjoin=lambda: Task.id == task_blockers.c.task_id,
        viewonly=True,
        lazy="raise_on_sql",
    )
    # Finished time on the task itself, and including its subtasks. Filled in by the
    # task queries (time entries import this module, so no column_property here).
    logged_minutes: Mapped[int] = query_expression(literal(0))
    logged_total_minutes: Mapped[int] = query_expression(literal(0))

    __table_args__ = (
        UniqueConstraint("project_id", "number"),
        CheckConstraint("start_date <= due_date", name="start_before_due"),
        CheckConstraint("parent_id <> id", name="not_own_parent"),
        # 10,000 hours, like EstimateMinutes in the schemas.
        CheckConstraint(
            "estimate_minutes >= 0 AND estimate_minutes <= 600000", name="estimate_range"
        ),
        CheckConstraint(
            "repeat IS NULL OR (due_date IS NOT NULL AND parent_id IS NULL)",
            name="repeat_needs_due_date",
        ),
        CheckConstraint("(repeat IS NULL) = (repeat_period IS NULL)", name="repeat_has_period"),
    )

    @property
    def key(self) -> str:
        return f"{self.project.key}-{self.number}"

    @property
    def billable_effective(self) -> bool:
        return self.project.billable_default if self.billable is None else self.billable

    @property
    def blocked_by(self) -> list[Task]:
        """The blockers that aren't archived, in number order."""
        return sorted(
            (task for task in self.blockers if task.archived_at is None), key=lambda t: t.number
        )

    @property
    def blocks(self) -> list[Task]:
        """The tasks (not archived) this one blocks, in number order."""
        return sorted(
            (task for task in self.blocking if task.archived_at is None), key=lambda t: t.number
        )

    @property
    def repeat_next_on(self) -> date | None:
        """The start of the next task's week or month: the one after this task's, or the
        current one if that's later (spawn_repeats skips periods that are over). Empty
        while there won't be one: no rule, the task is in a template (no customer), or the
        task, its project or its customer is archived (spawn_repeats skips those too)."""
        if (
            self.repeat is None
            or self.repeat_period is None
            or self.archived_at is not None
            or self.project.archived_at is not None
        ):
            return None
        # Only now: the customer is loaded just for tasks with a rule.
        customer = self.project.customer
        if customer is None or customer.archived_at is not None:
            return None
        return next_task_period(self.repeat_period, self.repeat, local_today())

    @property
    def repeat_next_due(self) -> date | None:
        """The next task's due date: the end of its week or month."""
        on = self.repeat_next_on
        return None if on is None or self.repeat is None else period_end(on, self.repeat)

    @property
    def subtask_count(self) -> int:
        return len(self.active_subtasks)

    @property
    def subtask_done_count(self) -> int:
        return sum(1 for subtask in self.active_subtasks if subtask.status not in OPEN_STATUSES)

    @property
    def subtask_estimate_minutes(self) -> int:
        """The active subtasks' estimates added up (0 without any)."""
        return sum(s.estimate_minutes or 0 for s in self.active_subtasks)

    @property
    def own_estimate_minutes(self) -> int | None:
        """What of the task's estimate its subtasks don't take: the work on the task itself
        (and on its unestimated subtasks); empty without an estimate."""
        if self.estimate_minutes is None:
            return None
        return max(0, self.estimate_minutes - self.subtask_estimate_minutes)

    @property
    def estimate_total_minutes(self) -> int | None:
        """The task's own estimate, which includes its subtasks'; without one, its active
        subtasks' added up; empty if none has one."""
        if self.estimate_minutes is not None:
            return self.estimate_minutes
        if any(s.estimate_minutes is not None for s in self.active_subtasks):
            return self.subtask_estimate_minutes
        return None


# Full-text search on title and description (see search/service.py).
Index("ix_tasks_search", task_document(Task.title, Task.description_md), postgresql_using="gin")
