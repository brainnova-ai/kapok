import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin
from kapok.users.models import User, enum_values

# What an event stores as the old and new value: text (title, status, dates as ISO, the
# waiting note), a flag (billable), minutes (estimate), the assignees as {"id", "name"}
# or the blockers as {"id", "key", "title"} (names kept as they were). bool comes before
# int so flags stay flags.
type ActivityValue = str | bool | int | list[dict[str, str]] | None


class ActivityKind(StrEnum):
    # new_value "repeat": created automatically as the next task of a repeating series;
    # "import": taken over from another tool, with its creator and date.
    CREATED = "created"
    ARCHIVED = "archived"
    RESTORED = "restored"
    TITLE = "title"
    DESCRIPTION = "description"  # no values; descriptions are too long to keep twice
    STATUS = "status"
    START_DATE = "start_date"
    DUE_DATE = "due_date"
    BILLABLE = "billable"
    # The category's name before and after (null: none), as it was then.
    CATEGORY = "category"
    ESTIMATE = "estimate"
    # No longer written (waiting became the status "paused"); kept for older history: the
    # note while waiting on the customer or internally (may be empty), else null.
    WAITING = "waiting"
    FOLLOW_UP = "follow_up"
    ASSIGNEES = "assignees"
    BLOCKERS = "blockers"
    REPEAT = "repeat"  # weekly, monthly or null
    # Where the task was and is: one item {"key", "project", "parent_key", "parent_title"}
    # each (parent empty for a top-level task); the key changes with the project.
    MOVED = "moved"


class ActivityEvent(IdMixin, Base):
    """One change to a task, for its history. Written once, never changed."""

    __tablename__ = "activity_events"

    task_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[ActivityKind] = mapped_column(
        Enum(ActivityKind, name="activity_kind", values_callable=enum_values)
    )
    old_value: Mapped[ActivityValue] = mapped_column(JSONB(none_as_null=True), nullable=True)
    new_value: Mapped[ActivityValue] = mapped_column(JSONB(none_as_null=True), nullable=True)
    # Through what the change was made: empty for the app, "claude" for the MCP tools.
    via: Mapped[str | None] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), sort_order=100)

    actor: Mapped[User] = relationship(lazy="raise_on_sql")
