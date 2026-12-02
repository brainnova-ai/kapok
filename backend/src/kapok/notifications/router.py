import uuid
from typing import Annotated

from fastapi import APIRouter, Query, status

from kapok.dates import local_today
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.notifications import lazy, service
from kapok.notifications.schemas import (
    NotificationRead,
    NotificationUpdate,
    UnreadNotificationCount,
)
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("")
async def list_notifications(
    session: SessionDep,
    user: CurrentUser,
    unread_only: bool = False,
    limit: Annotated[int, Query(ge=1, le=service.LIST_LIMIT_MAX)] = service.LIST_LIMIT,
) -> list[NotificationRead]:
    """Your latest notifications, newest first: `limit` of them (50 by default; ask for
    more to see older ones)."""
    today = local_today()
    await lazy.ensure_notifications(session, user, today)
    notifications = await service.list_notifications(
        session, user, today, unread_only=unread_only, limit=limit
    )
    return await service.to_reads(session, notifications, today)


@router.get("/unread-count")
async def get_unread_notification_count(
    session: SessionDep, user: CurrentUser
) -> UnreadNotificationCount:
    today = local_today()
    await lazy.ensure_notifications(session, user, today)
    return UnreadNotificationCount(count=await service.count_unread(session, user, today))


@router.post("/read", status_code=status.HTTP_204_NO_CONTENT)
async def read_notifications(
    session: SessionDep,
    user: CurrentUser,
    task_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None,
) -> None:
    """Marks your notifications as read: all of them, those on one task (`task_id`; not
    its due-date reminders), or those in one project's own chat (`project_id`). Pages
    call it for what is open, so seeing something reads its notifications."""
    await service.read_notifications(session, user, task_id=task_id, project_id=project_id)


@router.patch("/{notification_id}", responses=error_responses(404))
async def update_notification(
    notification_id: uuid.UUID, data: NotificationUpdate, session: SessionDep, user: CurrentUser
) -> NotificationRead:
    """Marks one notification as read or unread."""
    today = local_today()
    notification = await service.update_notification(
        session, notification_id, user, today, read=data.read
    )
    [updated] = await service.to_reads(session, [notification], today)
    return updated
