import re
import uuid
from datetime import UTC, datetime

from fastapi import status
from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload

from kapok.comments.models import Comment, CommentReaction, ReactionEmoji
from kapok.comments.schemas import CommentCreate, CommentUpdate
from kapok.errors import api_error
from kapok.notifications import service as notifications
from kapok.notifications.kinds import NotificationKind
from kapok.notifications.models import Notification
from kapok.projects import service as projects
from kapok.tasks.models import Task
from kapok.users.models import User, UserRole

NOT_FOUND = "comment_not_found"
FORBIDDEN = "comment_forbidden"
TARGET_INVALID = "comment_target_invalid"
REPLY_INVALID = "comment_reply_invalid"

# Tiptap's Markdown for a mention node: [@ id="<uuid>" label="Anna"]
MENTION = re.compile(r'\[@\s[^\]]*?\bid="([0-9a-fA-F-]{36})"')


def _select_comments() -> Select[Comment]:
    """Comments with everything CommentRead needs, so nothing lazy-loads later."""
    return select(Comment).options(
        joinedload(Comment.project),
        joinedload(Comment.task).joinedload(Task.project),
        joinedload(Comment.author),
        selectinload(Comment.reply_to).joinedload(Comment.author),
        selectinload(Comment.reactions).joinedload(CommentReaction.user),
    )


async def list_comments(
    session: AsyncSession, *, task_id: uuid.UUID | None, project_id: uuid.UUID | None
) -> list[Comment]:
    """A task's comments, or a project's own chat (without its tasks' comments); oldest first."""
    if (task_id is None) == (project_id is None):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TARGET_INVALID)
    query = _select_comments().where(Comment.archived_at.is_(None)).order_by(Comment.id)
    if task_id is not None:
        query = query.where(Comment.task_id == task_id)
    else:
        query = query.where(Comment.project_id == project_id, Comment.task_id.is_(None))
    return list(await session.scalars(query))


async def get_comment(session: AsyncSession, comment_id: uuid.UUID) -> Comment:
    comment = await session.scalar(
        _select_comments().where(Comment.id == comment_id).execution_options(populate_existing=True)
    )
    if comment is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return comment


async def create_comment(session: AsyncSession, data: CommentCreate, author: User) -> Comment:
    if data.task_id is not None:
        task = await session.get(Task, data.task_id)
        if task is None or (data.project_id is not None and data.project_id != task.project_id):
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TARGET_INVALID)
        project_id = task.project_id
    elif data.project_id is not None:
        project_id = (await projects.require_project(session, data.project_id)).id
    else:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TARGET_INVALID)

    answered = None
    if data.reply_to_id is not None:
        answered = await session.get(Comment, data.reply_to_id)
        # Only a message of the same chat, not deleted.
        if (
            answered is None
            or answered.archived_at is not None
            or answered.project_id != project_id
            or answered.task_id != data.task_id
        ):
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, REPLY_INVALID)

    comment = Comment(
        project_id=project_id,
        task_id=data.task_id,
        author_id=author.id,
        body_md=data.body_md,
        reply_to_id=data.reply_to_id,
    )
    session.add(comment)
    await session.flush()
    mentioned = await _mentioned_user_ids(session, data.body_md, author)
    await _notify(session, NotificationKind.MENTION, mentioned, comment, author)
    # Everyone involved in the task, or in the project's chat, hears about it, unless the
    # mention already told them; so does the author of the message it answers.
    involved = (
        await notifications.involved(session, comment.task_id)
        if comment.task_id is not None
        else await notifications.chat_involved(session, project_id)
    )
    if answered is not None:
        involved.add(answered.author_id)
    await _notify(session, NotificationKind.COMMENT, involved - mentioned, comment, author)
    await session.commit()
    return await get_comment(session, comment.id)


async def _notify(
    session: AsyncSession,
    kind: NotificationKind,
    recipients: set[uuid.UUID],
    comment: Comment,
    author: User,
) -> None:
    await notifications.notify(
        session,
        kind,
        recipients,
        actor=author,
        project_id=comment.project_id,
        task_id=comment.task_id,
        comment_id=comment.id,
    )


async def update_comment(
    session: AsyncSession, comment_id: uuid.UUID, data: CommentUpdate, user: User
) -> Comment:
    comment = await get_comment(session, comment_id)
    is_author = comment.author_id == user.id

    if data.archived is not None:
        if not is_author and user.role != UserRole.ADMIN:
            raise api_error(status.HTTP_403_FORBIDDEN, FORBIDDEN)
        if data.archived:
            comment.archived_at = comment.archived_at or datetime.now(UTC)
        else:
            comment.archived_at = None

    if data.body_md is not None and data.body_md != comment.body_md:
        if not is_author:
            raise api_error(status.HTTP_403_FORBIDDEN, FORBIDDEN)
        comment.body_md = data.body_md
        comment.edited_at = datetime.now(UTC)
        await _sync_mentions(session, comment, user)

    await session.commit()
    return await get_comment(session, comment.id)


async def set_reaction(
    session: AsyncSession, comment_id: uuid.UUID, emoji: ReactionEmoji | None, user: User
) -> Comment:
    """Your reaction to a message: a new one replaces yours (as in WhatsApp), `None`
    takes it back. The author hears about it, once per message: a later reaction updates
    that notification (unread again) instead of adding one."""
    comment = await get_comment(session, comment_id)
    if comment.archived_at is not None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    mine = await session.scalar(
        select(CommentReaction).where(
            CommentReaction.comment_id == comment.id, CommentReaction.user_id == user.id
        )
    )
    told = await session.scalar(
        select(Notification).where(
            Notification.comment_id == comment.id,
            Notification.user_id == comment.author_id,
            Notification.kind == NotificationKind.REACTION,
        )
    )
    if emoji is None:
        if mine is not None:
            await session.delete(mine)
        # Taken back before it was read: the author needn't hear about it any more.
        if told is not None and told.actor_id == user.id and told.read_at is None:
            await session.delete(told)
    elif mine is None or mine.emoji != emoji:
        if mine is None:
            session.add(CommentReaction(comment_id=comment.id, user_id=user.id, emoji=emoji))
        else:
            mine.emoji = emoji
        if told is not None:
            if user.id != comment.author_id:
                told.actor, told.reaction = user, emoji
                told.read_at, told.created_at = None, datetime.now(UTC)
        else:
            await notifications.notify(
                session,
                NotificationKind.REACTION,
                {comment.author_id},
                actor=user,
                project_id=comment.project_id,
                task_id=comment.task_id,
                comment_id=comment.id,
                reaction=emoji,
            )
    await session.commit()
    return await get_comment(session, comment.id)


async def _sync_mentions(session: AsyncSession, comment: Comment, author: User) -> None:
    """Keeps existing mention notifications (and whether they were read), adds new ones,
    drops removed ones. Someone already told about the comment (e.g. as an involved
    person) gets no second notification for a mention added later."""
    wanted = await _mentioned_user_ids(session, comment.body_md, author)
    existing = list(
        await session.scalars(
            select(Notification).where(
                Notification.comment_id == comment.id,
                Notification.kind == NotificationKind.MENTION,
            )
        )
    )
    told = set(
        await session.scalars(
            select(Notification.user_id).where(Notification.comment_id == comment.id)
        )
    )
    for mention in existing:
        if mention.user_id not in wanted:
            await session.delete(mention)
            told.discard(mention.user_id)
    await _notify(session, NotificationKind.MENTION, wanted - told, comment, author)


async def _mentioned_user_ids(session: AsyncSession, body_md: str, author: User) -> set[uuid.UUID]:
    """Active users mentioned in the text, except the author. Unknown ids are ignored,
    so a stale mention (e.g. of someone who left) never blocks saving."""
    ids: set[uuid.UUID] = set()
    for match in MENTION.finditer(body_md):
        try:
            ids.add(uuid.UUID(match.group(1)))
        except ValueError:
            continue
    ids.discard(author.id)
    if not ids:
        return set()
    return set(await session.scalars(select(User.id).where(User.id.in_(ids), User.active)))
