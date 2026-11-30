import uuid
from collections.abc import Sequence

from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.activity.models import ActivityEvent, ActivityKind, ActivityValue
from kapok.changes import change_via
from kapok.tasks.models import Task
from kapok.users.models import User

type Snapshot = dict[ActivityKind, ActivityValue]


def snapshot(task: Task) -> Snapshot:
    """The tracked fields of a task, as the history stores them."""
    assignees = sorted(task.assignees, key=lambda user: (user.name, user.id))
    return {
        ActivityKind.TITLE: task.title,
        ActivityKind.DESCRIPTION: task.description_md,
        ActivityKind.STATUS: task.status.value,
        ActivityKind.START_DATE: None if task.start_date is None else task.start_date.isoformat(),
        ActivityKind.DUE_DATE: None if task.due_date is None else task.due_date.isoformat(),
        ActivityKind.BILLABLE: task.billable,
        ActivityKind.ESTIMATE: task.estimate_minutes,
        ActivityKind.ASSIGNEES: [{"id": str(user.id), "name": user.name} for user in assignees],
        # All links, archived blockers too, so archiving one doesn't look like a removal.
        ActivityKind.BLOCKERS: [
            {"id": str(blocker.id), "key": blocker.key, "title": blocker.title}
            for blocker in sorted(task.blockers, key=lambda blocker: blocker.number)
        ],
        ActivityKind.REPEAT: None if task.repeat is None else task.repeat.value,
        # Stands for ARCHIVED/RESTORED; never stored under this kind.
        ActivityKind.ARCHIVED: task.archived_at is not None,
    }


def record_created(session: AsyncSession, task: Task, actor: User) -> None:
    session.add(
        ActivityEvent(
            task_id=task.id, actor_id=actor.id, kind=ActivityKind.CREATED, via=change_via.get()
        )
    )


async def record_created_many(
    session: AsyncSession, task_ids: Sequence[uuid.UUID], actor: User
) -> None:
    """`record_created` for many tasks, in one statement (copies from a template)."""
    events = [
        {
            "task_id": task_id,
            "actor_id": actor.id,
            "kind": ActivityKind.CREATED,
            "via": change_via.get(),
        }
        for task_id in task_ids
    ]
    await session.execute(insert(ActivityEvent), events)


def record_changes(session: AsyncSession, task: Task, before: Snapshot, actor: User) -> None:
    """Adds one event per field that differs from `before` (a snapshot taken earlier)."""
    for kind, new in snapshot(task).items():
        old = before[kind]
        if old == new:
            continue
        if kind == ActivityKind.ARCHIVED:
            kind = ActivityKind.ARCHIVED if new else ActivityKind.RESTORED
            old = new = None
        elif kind == ActivityKind.DESCRIPTION:
            old = new = None
        session.add(
            ActivityEvent(
                task_id=task.id,
                actor_id=actor.id,
                kind=kind,
                old_value=old,
                new_value=new,
                via=change_via.get(),
            )
        )


def record_category(
    session: AsyncSession, task: Task, names: tuple[str | None, str | None], actor: User
) -> None:
    """A changed category, by name (the history keeps the name it had then)."""
    session.add(
        ActivityEvent(
            task_id=task.id,
            actor_id=actor.id,
            kind=ActivityKind.CATEGORY,
            old_value=names[0],
            new_value=names[1],
            via=change_via.get(),
        )
    )


async def list_task_activity(session: AsyncSession, task_id: uuid.UUID) -> list[ActivityEvent]:
    """Oldest first (ids are time-ordered)."""
    query = (
        select(ActivityEvent)
        .options(joinedload(ActivityEvent.actor))
        .where(ActivityEvent.task_id == task_id)
        .order_by(ActivityEvent.id)
    )
    return list(await session.scalars(query))


def record_moved(
    session: AsyncSession,
    task: Task,
    places: tuple[dict[str, str], dict[str, str]],
    actor: User,
) -> None:
    """A move to another parent or project: where the task was and is now."""
    session.add(
        ActivityEvent(
            task_id=task.id,
            actor_id=actor.id,
            kind=ActivityKind.MOVED,
            old_value=[places[0]],
            new_value=[places[1]],
            via=change_via.get(),
        )
    )
