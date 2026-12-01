from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, Index, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.db.search import comment_document
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.users.models import User, enum_values


class ReactionEmoji(StrEnum):
    """The reactions a chat message can get: thumbs up, smile, tears of joy, folded hands
    and party popper (the app shows them as emoji)."""

    THUMBS_UP = "thumbs_up"
    SMILE = "smile"
    JOY = "joy"
    PRAY = "pray"
    TADA = "tada"


class Comment(IdMixin, TimestampMixin, Base):
    """A chat message on a task, or on a project when `task_id` is empty."""

    __tablename__ = "comments"

    # Always set (for task comments it is the task's project), so project-wide
    # queries need no join.
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True)
    task_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tasks.id"), index=True)
    author_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    # Tiptap Markdown; mentions look like [@ id="<user id>" label="Anna"].
    body_md: Mapped[str] = mapped_column(Text)
    # The message this one answers (same chat), shown as a quote above it.
    reply_to_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("comments.id"))
    edited_at: Mapped[datetime | None]
    archived_at: Mapped[datetime | None]

    project: Mapped[Project] = relationship(lazy="raise_on_sql")
    task: Mapped[Task | None] = relationship(lazy="raise_on_sql")
    author: Mapped[User] = relationship(lazy="raise_on_sql")
    reply_to: Mapped[Comment | None] = relationship(remote_side="Comment.id", lazy="raise_on_sql")
    reactions: Mapped[list[CommentReaction]] = relationship(
        lazy="raise_on_sql", order_by="CommentReaction.created_at"
    )


class CommentReaction(IdMixin, TimestampMixin, Base):
    """Someone's reaction to a chat message: one per person and message; a new one
    replaces it (as in WhatsApp)."""

    __tablename__ = "comment_reactions"

    comment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("comments.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    emoji: Mapped[ReactionEmoji] = mapped_column(
        Enum(ReactionEmoji, name="reaction_emoji", values_callable=enum_values)
    )

    user: Mapped[User] = relationship(lazy="raise_on_sql")

    __table_args__ = (UniqueConstraint("comment_id", "user_id"),)


# Full-text search on comments (see search/service.py).
Index("ix_comments_search", comment_document(Comment.body_md), postgresql_using="gin")
