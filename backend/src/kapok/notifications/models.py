import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, Enum, ForeignKey, Index, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.comments.models import Comment, ReactionEmoji
from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.notifications.kinds import NotificationKind
from kapok.projects.models import Project
from kapok.tasks.models import Task, TaskStatus
from kapok.users.models import User, enum_values


class Notification(IdMixin, TimestampMixin, Base):
    """Something that happened for `user`: a mention, an assignment, a status change, a
    comment on a task they're involved in, a task due soon or overdue, a project's budget
    running out, or conflicts in the coming week's plan. `read_at` drives the unread
    badge."""

    __tablename__ = "notifications"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[NotificationKind] = mapped_column(
        Enum(NotificationKind, name="notification_kind", values_callable=enum_values)
    )
    # Who did it; empty for what comes from the state of things (reminders, budgets, the
    # plan; see lazy.py).
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    # The task's project (so a mention in a project chat has a place too), or the project
    # whose budget it is. Empty only for the plan's conflicts, which are about everything.
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id"))
    task_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    comment_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("comments.id", ondelete="CASCADE")
    )
    # The new status, for a status change.
    status: Mapped[TaskStatus | None] = mapped_column(
        Enum(TaskStatus, name="task_status", values_callable=enum_values, create_type=False)
    )
    # The due date a reminder was about (one per due date and kind); it shows only while
    # the task still has that date.
    due_date: Mapped[date | None]
    # A budget notification's month (its 1st) for a monthly budget, empty for a total one;
    # the week (its Monday) of the plan's conflicts.
    period: Mapped[date | None]
    # A budget notification: how much of it is used (80 or 100 %), and the budget it was
    # about, so a changed budget can reach the same threshold again.
    threshold: Mapped[int | None]
    budget_minutes: Mapped[int | None]
    # The plan's conflicts: your own week if it's planned above your capacity, and for an
    # admin how many conflicts the plan has that week in all. Numbers as they were then.
    planned_minutes: Mapped[int | None]
    capacity_minutes: Mapped[int | None]
    conflict_count: Mapped[int | None]
    # A reaction: which one (the latest reactor's, see comments/service.py).
    reaction: Mapped[ReactionEmoji | None] = mapped_column(
        Enum(ReactionEmoji, name="reaction_emoji", values_callable=enum_values, create_type=False)
    )
    read_at: Mapped[datetime | None]
    # When a mention went out by email (mail/); set before sending, so it goes once.
    emailed_at: Mapped[datetime | None]

    actor: Mapped[User | None] = relationship(foreign_keys=[actor_id], lazy="raise_on_sql")
    project: Mapped[Project | None] = relationship(lazy="raise_on_sql")
    task: Mapped[Task | None] = relationship(lazy="raise_on_sql")
    comment: Mapped[Comment | None] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        # One mention, comment or reaction notification per comment and person (a new
        # reaction updates it).
        UniqueConstraint("user_id", "comment_id", "kind"),
        Index(
            "uq_notifications_due_soon",
            "user_id",
            "task_id",
            "due_date",
            unique=True,
            postgresql_where=text("kind = 'due_soon'"),
        ),
        Index(
            "uq_notifications_overdue",
            "user_id",
            "task_id",
            "due_date",
            unique=True,
            postgresql_where=text("kind = 'overdue'"),
        ),
        # Once per project, threshold, budget and month (a total budget has none).
        Index(
            "uq_notifications_budget",
            "user_id",
            "project_id",
            "threshold",
            "budget_minutes",
            "period",
            unique=True,
            postgresql_where=text("kind = 'budget'"),
            postgresql_nulls_not_distinct=True,
        ),
        # Once per week.
        Index(
            "uq_notifications_plan_conflicts",
            "user_id",
            "period",
            unique=True,
            postgresql_where=text("kind = 'plan_conflicts'"),
        ),
        CheckConstraint("project_id IS NOT NULL OR kind = 'plan_conflicts'", name="project_set"),
        # The unread badge and the newest-first list.
        Index("ix_notifications_user_id_read_at", "user_id", "read_at"),
    )
