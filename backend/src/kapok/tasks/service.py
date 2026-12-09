import re
import uuid
from collections.abc import Collection, Sequence
from datetime import UTC, date, datetime, timedelta
from functools import cache
from typing import Any

from fastapi import status
from sqlalchemy import ColumnElement, Select, func, insert, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, joinedload, selectinload, with_expression

from kapok.activity import service as activity
from kapok.activity.models import ActivityEvent, ActivityKind
from kapok.categories import service as categories
from kapok.comments.models import Comment
from kapok.config import get_settings
from kapok.customers.models import Customer
from kapok.dates import local_today
from kapok.errors import api_error
from kapok.notifications import service as notifications
from kapok.notifications.kinds import NotificationKind
from kapok.notifications.models import Notification
from kapok.projects import service as projects
from kapok.projects.models import Project
from kapok.projects.schemas import ProjectCreate, ProjectFromTemplate, ProjectToTemplate
from kapok.tasks.models import (
    OPEN_STATUSES,
    TITLE_MAX,
    Task,
    TaskStatus,
    task_assignees,
    task_blockers,
)
from kapok.tasks.repeat import TaskRepeat, period_end, period_start, with_period
from kapok.tasks.schemas import (
    TaskBulkUpdate,
    TaskCreate,
    TaskFromTemplate,
    TaskMove,
    TaskToTemplate,
    TaskUpdate,
)
from kapok.tasks.totals import task_logged_minutes
from kapok.users.models import User

NOT_FOUND = "task_not_found"
PARENT_INVALID = "task_parent_invalid"
ESTIMATE_OVER_PARENT = "task_estimate_over_parent"
DATES_INVALID = "task_dates_invalid"
DATE_OUT_OF_RANGE = "task_date_out_of_range"
# Task dates outside these are typos (2206 for 2026), which would stretch the Gantt chart
# over centuries.
DATE_MIN = date(2000, 1, 1)
DATE_MAX = date(2099, 12, 31)
ASSIGNEE_INVALID = "task_assignee_invalid"
BLOCKER_INVALID = "task_blocker_invalid"
TEMPLATE_INVALID = "template_invalid"
TEMPLATE_DATES_INVALID = "template_dates_invalid"
REPEAT_INVALID = "task_repeat_invalid"
MOVE_INVALID = "task_move_invalid"
MOVE_HAS_SUBTASKS = "task_move_has_subtasks"
MOVE_REPEATS = "task_move_repeats"
# Marks the history's "created" event of a task a repeating series created by itself.
REPEAT_CREATED = "repeat"
# The task every project gets for its share of a jour fixe.
JOUR_FIXE_TITLE = "Jour fixe"
# A new top-level task with this in its title is a retainer: with JOUR_FIXE it gets its
# own "Jour fixe" subtask.
RETAINER = "retainer"

TASK_KEY = re.compile(r"^([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,9})$")


@cache
def _select_tasks() -> Select[Task]:
    """Tasks with everything TaskRead needs, so nothing lazy-loads later. Built once: building
    it takes longer than running it, and statements don't change once built."""
    logged = (
        with_expression(Task.logged_minutes, task_logged_minutes(subtasks=False)),
        with_expression(Task.logged_total_minutes, task_logged_minutes(subtasks=True)),
    )
    return select(Task).options(
        joinedload(Task.project).joinedload(Project.customer),
        # A task keeps the values it was first loaded with, and the parent, the next task
        # and the subtasks (the planning reads theirs) may be in the result too: loaded
        # after the main rows and with the same expressions, they're right either way.
        # (Joined, a parent coming after its subtask would keep the expressions' defaults:
        # 0 logged.)
        selectinload(Task.parent).options(joinedload(Task.project), *logged),
        selectinload(Task.repeat_next).options(joinedload(Task.project), *logged),
        selectinload(Task.assignees),
        selectinload(Task.blockers).joinedload(Task.project),
        selectinload(Task.active_subtasks).options(*logged),
        *logged,
    )


async def list_tasks(
    session: AsyncSession,
    *,
    project_id: uuid.UUID | None = None,
    customer_id: uuid.UUID | None = None,
    parent_id: uuid.UUID | None = None,
    top_level_only: bool = False,
    assignee_ids: Sequence[uuid.UUID] = (),
    assigned_since: datetime | None = None,
    statuses: Sequence[TaskStatus] = (),
    due_from: date | None = None,
    due_to: date | None = None,
    blocked: bool | None = None,
    jour_fixe: bool | None = None,
    templates: bool = False,
    include_archived: bool = False,
    ids: Collection[uuid.UUID] | None = None,
) -> list[Task]:
    """Lists across projects leave out the templates' tasks; `templates` lists only those
    (of templates that aren't archived, since only those can be copied from). `ids` keeps
    only those tasks (an empty one: none). `assigned_since` keeps the tasks one of
    `assignee_ids` got at or after that moment."""
    query = _select_tasks().order_by(Task.position, Task.number)
    if ids is not None:
        query = query.where(Task.id.in_(ids))
    if templates:
        query = query.where(_in_template(include_archived=False))
    elif project_id is None and parent_id is None:
        query = query.where(~_in_template(include_archived=True))
    if project_id is not None:
        query = query.where(Task.project_id == project_id)
    if customer_id is not None:
        query = query.where(
            Task.project_id.in_(select(Project.id).where(Project.customer_id == customer_id))
        )
    if parent_id is not None:
        query = query.where(Task.parent_id == parent_id)
    if top_level_only:
        query = query.where(Task.parent_id.is_(None))
    if assignee_ids:
        assigned = select(task_assignees.c.task_id).where(
            task_assignees.c.user_id.in_(assignee_ids)
        )
        if assigned_since is not None:
            assigned = assigned.where(task_assignees.c.assigned_at >= assigned_since)
        query = query.where(Task.id.in_(assigned))
    if statuses:
        query = query.where(Task.status.in_(statuses))
    if jour_fixe is not None:
        query = query.where(Task.jour_fixe.is_(jour_fixe))
    if jour_fixe:
        # A finished (or archived) retainer takes no more time, nor does its jour fixe.
        parent = aliased(Task)
        query = query.where(
            or_(
                Task.parent_id.is_(None),
                Task.parent_id.in_(
                    select(parent.id).where(
                        parent.status.in_(OPEN_STATUSES), parent.archived_at.is_(None)
                    )
                ),
            )
        )
    if due_from is not None:
        query = query.where(Task.due_date >= due_from)
    if due_to is not None:
        query = query.where(Task.due_date <= due_to)
    if blocked is not None:
        has_open_blocker = (
            select(task_blockers.c.task_id)
            .join(blocker := aliased(Task), blocker.id == task_blockers.c.blocker_id)
            .where(blocker.status.in_(OPEN_STATUSES), blocker.archived_at.is_(None))
        )
        # Finished tasks wait on nobody, whatever their blockers do.
        is_blocked = Task.id.in_(has_open_blocker) & Task.status.in_(OPEN_STATUSES)
        query = query.where(is_blocked if blocked else ~is_blocked)
    if not include_archived:
        query = query.where(Task.archived_at.is_(None))
    return list(await session.scalars(query))


@cache
def _select_task_detail() -> Select[Task]:
    """One task for its page: also the tasks waiting on it (lists don't need those)."""
    return _select_tasks().options(selectinload(Task.blocking).joinedload(Task.project))


async def get_task(session: AsyncSession, task_id: uuid.UUID) -> Task:
    task = await session.scalar(
        _select_task_detail().where(Task.id == task_id).execution_options(populate_existing=True)
    )
    if task is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return task


async def get_task_by_key(session: AsyncSession, key: str) -> Task:
    """Finds a task by its readable id, e.g. ACME-42 (case-insensitive)."""
    match = TASK_KEY.match(key)
    if match is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    project_key, number = match.group(1).upper(), int(match.group(2))
    task = await session.scalar(
        _select_task_detail()
        .join(Task.project)
        .where(Project.key == project_key, Task.number == number)
    )
    if task is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return task


async def create_task(session: AsyncSession, data: TaskCreate, created_by: User) -> Task:
    task = await add_task(session, data, created_by)
    await session.commit()
    return await get_task(session, task.id)


async def create_tasks(
    session: AsyncSession, data: Sequence[TaskCreate], created_by: User
) -> list[Task]:
    """Several new tasks in one transaction: if one fails, none is created."""
    added = [await add_task(session, item, created_by) for item in data]
    await session.commit()
    return await _get_tasks(session, [task.id for task in added])


async def add_task(session: AsyncSession, data: TaskCreate, created_by: User) -> Task:
    """A new task with its history and notifications, without committing (callers that
    add more to the same transaction, such as feedback, commit themselves)."""
    project = await projects.require_project(session, data.project_id)
    if data.parent_id is not None:
        parent = await session.get(Task, data.parent_id)
        if parent is None or parent.parent_id is not None or parent.project_id != project.id:
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, PARENT_INVALID)
    if data.repeat is not None and data.due_date is None:
        data = data.model_copy(update={"due_date": _first_due(data.repeat, data.start_date)})
    _check_dates(data.start_date, data.due_date)
    _check_date_range(data.start_date, data.due_date)
    _check_repeat(
        repeat=data.repeat,
        due=data.due_date,
        parent_id=data.parent_id,
        continued=False,
        repeat_sent=data.repeat is not None,
    )
    await categories.check_choosable(session, data.category_id)

    task = Task(
        **data.model_dump(exclude={"assignee_ids"}),
        number=await next_number(session, project.id),
        position=await next_position(session, project.id, data.parent_id),
        created_by_id=created_by.id,
    )
    task.assignees = await _assignees(session, data.assignee_ids)
    _set_period(task)
    over_before = (
        await _estimate_overrun(session, data.parent_id)
        if data.parent_id is not None and data.estimate_minutes is not None
        else 0
    )
    session.add(task)
    await session.flush()
    if task.estimate_minutes is not None:
        await _check_estimates(session, task, over_before)
    activity.record_created(session, task, created_by)
    await notifications.notify(
        session,
        NotificationKind.ASSIGNED,
        (user.id for user in task.assignees),
        actor=created_by,
        project_id=task.project_id,
        task_id=task.id,
    )
    await _add_retainer_jour_fixe(session, task, created_by)
    return task


async def _add_retainer_jour_fixe(session: AsyncSession, task: Task, actor: User) -> None:
    """With JOUR_FIXE, a new retainer (a top-level task with "Retainer" in its title, not
    switched on itself) gets a "Jour fixe" subtask, which the jour fixe then books its
    project's share on. Without committing."""
    if (
        get_settings().jour_fixe
        and task.parent_id is None
        and not task.jour_fixe
        and RETAINER in task.title.lower()
    ):
        await add_task(
            session,
            TaskCreate(
                project_id=task.project_id,
                parent_id=task.id,
                title=JOUR_FIXE_TITLE,
                jour_fixe=True,
            ),
            actor,
        )


async def update_task(
    session: AsyncSession, task_id: uuid.UUID, data: TaskUpdate, actor: User
) -> Task:
    if {"estimate_minutes", "archived"} & data.model_fields_set:
        # A subtask's estimate is checked against its parent's, which _check_estimates
        # locks. Locked before the subtask, in the order archiving the parent locks them
        # (it, then its subtasks), so the two can't deadlock.
        parent_id = select(Task.parent_id).where(Task.id == task_id).scalar_subquery()
        await session.execute(
            select(Task.id).where(Task.id == parent_id).with_for_update(key_share=True)
        )
    # Waits while spawn_repeats continues the task's series; get_task then reads the task
    # fresh, so the checks below see the series as it is now.
    await session.execute(select(Task.id).where(Task.id == task_id).with_for_update(key_share=True))
    task = await get_task(session, task_id)
    changes = data.model_dump(exclude_unset=True)
    repeat: TaskRepeat | None = changes.get("repeat", task.repeat)
    repeat_changes = repeat != task.repeat
    if repeat_changes and repeat is not None and "due_date" not in changes:
        changes["due_date"] = _first_due(repeat, changes.get("start_date", task.start_date))
    _check_date_range(changes.get("start_date"), changes.get("due_date"))
    _check_repeat(
        repeat=repeat,
        due=changes.get("due_date", task.due_date),
        parent_id=task.parent_id,
        continued=task.repeat_next_id is not None,
        repeat_sent="repeat" in changes,
    )
    assignee_ids = changes.pop("assignee_ids", None)
    assignees = None if assignee_ids is None else await _assignees(session, assignee_ids)
    await _apply_update(
        session, task, changes, actor, assignees=assignees, repeat_changes=repeat_changes
    )
    await session.commit()
    return await get_task(session, task.id)


async def update_tasks(session: AsyncSession, data: TaskBulkUpdate, actor: User) -> list[Task]:
    """The same change for several tasks in one transaction. Everything that can fail is
    checked before the first task changes, so a failed request changes nothing."""
    ids = list(dict.fromkeys(data.task_ids))
    # As in update_task: waits while spawn_repeats continues a series, then reads fresh.
    # Locked in id order so concurrent bulk edits can't deadlock.
    await session.execute(
        select(Task.id).where(Task.id.in_(ids)).order_by(Task.id).with_for_update(key_share=True)
    )
    tasks = await _get_tasks(session, ids)
    changes = data.model_dump(
        exclude_unset=True, exclude={"task_ids", "add_assignee_ids", "remove_assignee_ids"}
    )
    _check_date_range(changes.get("start_date"), changes.get("due_date"))
    if "start_date" in changes or "due_date" in changes:
        for task in tasks:
            _check_dates(
                changes.get("start_date", task.start_date), changes.get("due_date", task.due_date)
            )
    if "due_date" in changes:
        for task in tasks:
            _check_repeat(
                repeat=task.repeat,
                due=data.due_date,
                parent_id=task.parent_id,
                continued=task.repeat_next_id is not None,
                repeat_sent=False,
            )
    added = await _assignees(session, data.add_assignee_ids)
    # Removing needs no check: a former teammate can still be taken off a task.
    removed = set(data.remove_assignee_ids)

    for task in tasks:
        assignees = None
        if added or removed:
            kept = [user for user in task.assignees if user.id not in removed]
            kept_ids = {user.id for user in kept}
            assignees = kept + [user for user in added if user.id not in kept_ids]
        await _apply_update(session, task, dict(changes), actor, assignees=assignees)
    await session.commit()
    return await _get_tasks(session, ids)


async def move_task(session: AsyncSession, task_id: uuid.UUID, data: TaskMove, actor: User) -> Task:
    """Moves a task under another parent or to the top level, in its project or another
    one (see TaskMove)."""
    if data.parent_id is not None:
        # Locked before the task, as update_task does (the estimates check locks it too).
        await session.execute(
            select(Task.id).where(Task.id == data.parent_id).with_for_update(key_share=True)
        )
    await session.execute(select(Task.id).where(Task.id == task_id).with_for_update(key_share=True))
    task = await get_task(session, task_id)
    if task.parent_id == data.parent_id and task.project_id == data.project_id:
        return task  # already there
    target = await projects.require_project(session, data.project_id)
    if (
        task.archived_at is not None
        or task.project.is_template
        or target.is_template
        or target.archived_at is not None
    ):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, MOVE_INVALID)
    parent = None
    if data.parent_id is not None:
        parent = await session.get(Task, data.parent_id)
        if (
            parent is None
            or parent.id == task.id
            or parent.parent_id is not None
            or parent.project_id != target.id
            or parent.archived_at is not None
        ):
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, PARENT_INVALID)
        has_subtasks = await session.scalar(
            select(func.count()).select_from(Task).where(Task.parent_id == task.id)
        )
        if has_subtasks:
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, MOVE_HAS_SUBTASKS)
        if task.repeat is not None:
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, MOVE_REPEATS)
    over_before = (
        await _estimate_overrun(session, parent.id)
        if parent is not None and task.estimate_minutes is not None
        else 0
    )

    # The subtasks go along to another project (archived ones too: they keep their parent).
    subtasks = (
        list(
            await session.scalars(
                _select_tasks().where(Task.parent_id == task.id).order_by(Task.number)
            )
        )
        if task.project_id != target.id
        else []
    )
    moved = [task, *subtasks]
    before = {item.id: (activity.snapshot(item), _location(item)) for item in moved}
    task.position = await next_position(session, target.id, data.parent_id)
    task.parent_id = data.parent_id
    task.parent = parent
    if task.project_id != target.id:
        await _change_project(session, moved, target)
    await session.flush()
    if parent is not None and task.estimate_minutes is not None:
        await _check_estimates(session, task, over_before)
    for item in moved:
        snapshot, location = before[item.id]
        after = activity.snapshot(item)
        if _ids(snapshot[ActivityKind.BLOCKERS]) == _ids(after[ActivityKind.BLOCKERS]):
            # Only their keys changed (moved along): not a change of the links.
            snapshot[ActivityKind.BLOCKERS] = after[ActivityKind.BLOCKERS]
        activity.record_changes(session, item, snapshot, actor)
        activity.record_moved(session, item, (location, _location(item)), actor)
    await session.commit()
    return await get_task(session, task.id)


def _ids(links: Any) -> set[str]:
    """The task ids in a snapshot's list of linked tasks."""
    return {link["id"] for link in links}


def _location(task: Task) -> dict[str, str]:
    """Where a task is, for its history (see ActivityKind.MOVED)."""
    parent = task.parent
    return {
        "key": task.key,
        "project": task.project.name,
        "parent_key": "" if parent is None else parent.key,
        "parent_title": "" if parent is None else parent.title,
    }


async def _change_project(session: AsyncSession, moved: list[Task], target: Project) -> None:
    """Puts the tasks (a task and its subtasks) into `target` with new keys. Through the
    ORM, so billing/guard.py sees the time going along (see Task.project_id)."""
    moved_ids = {item.id for item in moved}
    first = await next_number(session, target.id, count=len(moved))
    for offset, item in enumerate(moved):
        item.project_id = target.id
        item.project = target
        item.number = first + offset
        # The jour fixe task is the old project's; the new one has its own.
        item.jour_fixe = False
        # Blockers are tasks of the same project: links to tasks left behind go.
        item.blockers = [blocker for blocker in item.blockers if blocker.id in moved_ids]
    # The other direction: tasks left behind that waited on one of these.
    await session.execute(
        task_blockers.delete().where(
            task_blockers.c.blocker_id.in_(moved_ids), task_blockers.c.task_id.not_in(moved_ids)
        )
    )
    await session.execute(
        update(Comment).where(Comment.task_id.in_(moved_ids)).values(project_id=target.id)
    )
    await session.execute(
        update(Notification).where(Notification.task_id.in_(moved_ids)).values(project_id=target.id)
    )


async def mark_started(session: AsyncSession, task_id: uuid.UUID, actor: User) -> None:
    """Time on a task means work on it: one still "Not started" or "Paused" goes to "In
    progress", and so does its parent (whose time includes it) when not started yet, with
    history and notifications like any change by hand. Finished ones stay finished. Without
    committing. Usually nothing changes, so only a task that does is loaded in full."""
    next_id: uuid.UUID | None = task_id
    booked = True
    while next_id is not None:
        row = (
            await session.execute(select(Task.status, Task.parent_id).where(Task.id == next_id))
        ).one_or_none()
        if row is None:
            break
        changes: dict[str, Any] = {}
        # A paused parent stays paused: time on one subtask doesn't resume all of it.
        if row.status == TaskStatus.NOT_STARTED or (booked and row.status == TaskStatus.PAUSED):
            changes["status"] = TaskStatus.IN_PROGRESS
        if changes:
            task = await session.scalar(_select_tasks().where(Task.id == next_id))
            if task is not None:
                await _apply_update(session, task, changes, actor)
        booked = False
        next_id = row.parent_id


async def _get_tasks(session: AsyncSession, ids: list[uuid.UUID]) -> list[Task]:
    """The tasks with these ids, in that order (freshly loaded); 404 if one is missing."""
    found = {
        task.id: task
        for task in await session.scalars(
            _select_tasks().where(Task.id.in_(ids)).execution_options(populate_existing=True)
        )
    }
    if len(found) != len(ids):
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return [found[task_id] for task_id in ids]


async def _apply_update(
    session: AsyncSession,
    task: Task,
    changes: dict[str, Any],
    actor: User,
    *,
    assignees: list[User] | None = None,
    repeat_changes: bool = False,
) -> None:
    """Applies `changes` (TaskUpdate fields that were sent) and records the history,
    without committing. `assignees` replaces the set when given; `repeat_changes` says
    the repeat rule changed, so the task's period is set anew."""
    before = activity.snapshot(task)
    category_before = task.category_id
    was_assigned = {user.id for user in task.assignees}
    estimate_before, was_archived = task.estimate_minutes, task.archived_at is not None
    over_before = (
        await _estimate_overrun(session, task.parent_id or task.id)
        if {"estimate_minutes", "archived"} & changes.keys()
        else 0
    )
    if (archived := changes.pop("archived", None)) is not None:
        await _set_archived(session, task, archived=archived)
        if not archived:
            await _drop_circles(session, task, actor)
    if assignees is not None:
        task.assignees = assignees
    add_blockers = changes.pop("add_blocker_ids", [])
    remove_blockers = changes.pop("remove_blocker_ids", [])
    if add_blockers or remove_blockers:
        task.blockers = await _blockers(session, task, add=add_blockers, remove=remove_blockers)
    for required in ("title", "description_md", "status", "position", "jour_fixe"):
        if required in changes and changes[required] is None:
            del changes[required]  # these can't be cleared
    if changes.get("category_id") not in (None, task.category_id):
        # An archived one stays on its tasks, but can't be chosen anew.
        await categories.check_choosable(session, changes["category_id"])
    for field, value in changes.items():
        setattr(task, field, value)
    _check_dates(task.start_date, task.due_date)
    if repeat_changes:
        _set_period(task)
    restored = was_archived and task.archived_at is None
    if task.estimate_minutes != estimate_before or restored:
        await _check_estimates(session, task, over_before)
    activity.record_changes(session, task, before, actor)
    if task.category_id != category_before:
        names = (
            await categories.name_of(session, category_before),
            await categories.name_of(session, task.category_id),
        )
        activity.record_category(session, task, names, actor)
    await _notify_changes(session, task, before, was_assigned, actor)


async def _notify_changes(
    session: AsyncSession,
    task: Task,
    before: activity.Snapshot,
    was_assigned: set[uuid.UUID],
    actor: User,
) -> None:
    """New assignees hear they were assigned; everyone else involved in the task (its
    assignees, its creator, whoever commented on it) hears about a new status."""
    added = {user.id for user in task.assignees} - was_assigned
    await notifications.notify(
        session,
        NotificationKind.ASSIGNED,
        added,
        actor=actor,
        project_id=task.project_id,
        task_id=task.id,
    )
    if before[ActivityKind.STATUS] != task.status.value:
        await notifications.notify(
            session,
            NotificationKind.STATUS,
            await notifications.involved(session, task.id) - added,
            actor=actor,
            project_id=task.project_id,
            task_id=task.id,
            status=task.status,
        )
        was_open = before[ActivityKind.STATUS] in {
            open_status.value for open_status in OPEN_STATUSES
        }
        if was_open and task.status not in OPEN_STATUSES:
            await _notify_unblocked(session, task, actor)


async def _notify_unblocked(session: AsyncSession, blocker: Task, actor: User) -> None:
    """The open tasks `blocker` was the last open blocker of: their assignees hear they
    can start now. Blockers that are archived don't count, like on the task page."""
    other = aliased(Task)
    still_blocked = (
        select(task_blockers.c.task_id)
        .join(other, other.id == task_blockers.c.blocker_id)
        .where(
            task_blockers.c.task_id == Task.id,
            other.id != blocker.id,
            other.archived_at.is_(None),
            other.status.in_(OPEN_STATUSES),
        )
        .exists()
    )
    freed = await session.execute(
        select(Task.id, Task.project_id)
        .join(task_blockers, task_blockers.c.task_id == Task.id)
        .where(
            task_blockers.c.blocker_id == blocker.id,
            Task.archived_at.is_(None),
            Task.status.in_(OPEN_STATUSES),
            ~still_blocked,
        )
    )
    for task_id, project_id in freed.all():
        assignees = await session.scalars(
            select(task_assignees.c.user_id).where(task_assignees.c.task_id == task_id)
        )
        await notifications.notify(
            session,
            NotificationKind.UNBLOCKED,
            set(assignees),
            actor=actor,
            project_id=project_id,
            task_id=task_id,
        )


async def _set_archived(session: AsyncSession, task: Task, *, archived: bool) -> None:
    """Archiving a task archives its subtasks too; restoring it brings back the ones
    archived with it (not those archived on their own before)."""
    if archived:
        if task.archived_at is not None:
            return  # keep the first date
        task.archived_at = datetime.now(UTC)
        await session.execute(
            update(Task)
            .where(Task.parent_id == task.id, Task.archived_at.is_(None))
            .values(archived_at=task.archived_at)
        )
    elif task.archived_at is not None:
        await session.execute(
            update(Task)
            .where(Task.parent_id == task.id, Task.archived_at == task.archived_at)
            .values(archived_at=None)
        )
        task.archived_at = None


async def _check_estimates(session: AsyncSession, task: Task, over_before: int) -> None:
    """The active subtasks' estimates together can't exceed their parent's (when it has
    one): the parent's is usually what was sold. A family that is already over (imported
    that way) can be fixed step by step, so only a change that takes it further over is
    refused: `over_before` is how far over it was before (_estimate_overrun)."""
    if await _estimate_overrun(session, task.parent_id or task.id) > over_before:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, ESTIMATE_OVER_PARENT)


async def _estimate_overrun(session: AsyncSession, parent_id: uuid.UUID) -> int:
    """How far the active subtasks' estimates together go over their parent's, as the
    pending changes leave them (0 when they don't or it has none). The parent stays locked
    until the commit, so two subtasks changed at once can't both squeeze in (update_task
    locks it before the subtask)."""
    await session.flush()
    await session.execute(
        select(Task.id).where(Task.id == parent_id).with_for_update(key_share=True)
    )
    subtask = aliased(Task)
    parent_minutes, subtask_minutes = (
        await session.execute(
            select(Task.estimate_minutes, func.sum(subtask.estimate_minutes))
            .outerjoin(subtask, (subtask.parent_id == Task.id) & subtask.archived_at.is_(None))
            .where(Task.id == parent_id)
            .group_by(Task.id)
        )
    ).one()
    if parent_minutes is None:
        return 0
    return max((subtask_minutes or 0) - parent_minutes, 0)


def _check_repeat(
    *,
    repeat: TaskRepeat | None,
    due: date | None,
    parent_id: uuid.UUID | None,
    continued: bool,
    repeat_sent: bool,
) -> None:
    """A repeating task is a top-level task with a due date. Once its series has moved on
    (`continued`), the rule belongs to the newer task, and any `repeat` sent (even the
    current value) is refused: it comes from an outdated view, e.g. stopping a series that
    just moved on, and mustn't be dropped silently. Checked before anything changes."""
    if (continued and repeat_sent) or (
        repeat is not None and (due is None or parent_id is not None)
    ):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, REPEAT_INVALID)


def _first_due(repeat: TaskRepeat, start: date | None) -> date:
    """The due date of a task that starts repeating without one: the end of the week or
    month of its start date or today, whichever is later (never a period already over)."""
    today = local_today()
    return period_end(today if start is None else max(start, today), repeat)


def _set_period(task: Task) -> None:
    """For a new rule: the task is for the week or month of its due date, which goes at the
    end of its name ("Report (KW 42)"). From then on the period sets the schedule; moving
    the due date changes neither. No rule, no period (the name keeps it)."""
    if task.repeat is None or task.due_date is None:
        task.repeat_period = None
        return
    task.repeat_period = period = period_start(task.due_date, task.repeat)
    task.title = with_period(task.title, period, task.repeat, TITLE_MAX)


async def spawn_repeats(session: AsyncSession, today: date) -> int:
    """Creates the task for today's week or month of each series whose newest task is for
    an earlier one. At most one per series: periods that ended without a task (downtime,
    a restored task or project) are skipped, not caught up. Returns how many it created."""
    series = list(await session.scalars(_select_due_series(today)))
    for task in series:
        await _continue_series(session, task, today)
    await session.commit()  # also releases the locks
    return len(series)


def _select_due_series(today: date) -> Select[Task]:
    """The newest tasks of the series whose next week or month has started; archived
    tasks, projects and customers pause a series. Locked without blocking foreign key
    checks (new subtasks, time entries), skipping tasks another run or an update holds,
    so concurrent runs never double up. Read fresh, not from earlier loads."""
    week = period_start(today, TaskRepeat.WEEKLY)
    month = period_start(today, TaskRepeat.MONTHLY)
    return (
        select(Task)
        .join(Task.project)
        .join(Project.customer)
        .options(selectinload(Task.assignees), selectinload(Task.active_subtasks))
        .where(
            Task.repeat_next_id.is_(None),
            Task.archived_at.is_(None),
            Project.archived_at.is_(None),
            Customer.archived_at.is_(None),
            or_(
                (Task.repeat == TaskRepeat.WEEKLY) & (Task.repeat_period < week),
                (Task.repeat == TaskRepeat.MONTHLY) & (Task.repeat_period < month),
            ),
        )
        # New task numbers lock project rows; taken in the same order by every run, so
        # overlapping runs can't deadlock.
        .order_by(Task.project_id)
        .with_for_update(skip_locked=True, of=Task, key_share=True)
        .execution_options(populate_existing=True)
    )


async def _continue_series(session: AsyncSession, task: Task, today: date) -> None:
    """The series' task for today's week or month: a fresh copy (no subtasks, so only the
    estimate they don't take; a retainer gets a new "Jour fixe" one; not started, only the
    assignees still active) due at the period's end, starting with it if the previous task
    had a start date. Owned by whoever created the series; its history says it was created
    automatically. The rule moves to it from the previous task."""
    repeat = task.repeat
    assert repeat is not None  # set on the tasks spawn_repeats picks
    period = period_start(today, repeat)
    following = Task(
        project_id=task.project_id,
        number=await next_number(session, task.project_id),
        position=await next_position(session, task.project_id, None),
        title=with_period(task.title, period, repeat, TITLE_MAX),
        description_md=task.description_md,
        billable=task.billable,
        jour_fixe=task.jour_fixe,
        estimate_minutes=task.own_estimate_minutes,
        start_date=None if task.start_date is None else period,
        due_date=period_end(period, repeat),
        repeat=repeat,
        repeat_period=period,
        created_by_id=task.created_by_id,
    )
    following.assignees = [user for user in task.assignees if user.active]
    session.add(following)
    await session.flush()
    await _add_retainer_jour_fixe(
        session, following, await session.get_one(User, task.created_by_id)
    )
    task.repeat_next_id = following.id
    task.repeat = task.repeat_period = None
    session.add(
        ActivityEvent(
            task_id=following.id,
            actor_id=task.created_by_id,
            kind=ActivityKind.CREATED,
            new_value=REPEAT_CREATED,
        )
    )


def _check_dates(start: date | None, due: date | None) -> None:
    if start is not None and due is not None and start > due:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, DATES_INVALID)


def _check_date_range(*days: date | None) -> None:
    """The dates being set lie within DATE_MIN and DATE_MAX. Only those: one already saved
    outside (imported) doesn't block other changes."""
    if any(day is not None and not DATE_MIN <= day <= DATE_MAX for day in days):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, DATE_OUT_OF_RANGE)


async def _assignees(session: AsyncSession, user_ids: Sequence[uuid.UUID]) -> list[User]:
    unique_ids = set(user_ids)
    if not unique_ids:
        return []
    users = list(await session.scalars(select(User).where(User.id.in_(unique_ids), User.active)))
    if len(users) != len(unique_ids):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, ASSIGNEE_INVALID)
    return users


async def _blockers(
    session: AsyncSession,
    task: Task,
    *,
    add: Sequence[uuid.UUID],
    remove: Sequence[uuid.UUID],
) -> list[Task]:
    """The task's blockers after removing and adding some. New ones are tasks of the same
    project, not the task itself and not archived, and none that already waits on this
    task, directly or through others. Removing one that isn't linked does nothing."""
    removed = set(remove)
    kept = [old for old in task.blockers if old.id not in removed]
    new_ids = set(add) - {old.id for old in kept}
    if not new_ids:
        return kept
    if task.id in new_ids:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, BLOCKER_INVALID)
    # One change to the project's links at a time: without the lock, two requests could each
    # pass the circle check and together close a circle.
    await session.execute(select(Project.id).where(Project.id == task.project_id).with_for_update())
    new = list(
        await session.scalars(
            select(Task)
            .options(joinedload(Task.project))
            .where(
                Task.id.in_(new_ids),
                Task.project_id == task.project_id,
                Task.archived_at.is_(None),
            )
        )
    )
    if len(new) != len(new_ids):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, BLOCKER_INVALID)
    waits_on = await _active_links(session, task.project_id, without=task.id)
    # A new blocker that (through others) waits on this task would close a circle.
    if any(_reaches(waits_on, blocker_id, task.id) for blocker_id in new_ids):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, BLOCKER_INVALID)
    return [*kept, *new]


async def _active_links(
    session: AsyncSession, project_id: uuid.UUID, *, without: uuid.UUID
) -> dict[uuid.UUID, set[uuid.UUID]]:
    """Who waits on whom in the project, between tasks that aren't archived (archived ones
    are out of play), leaving out the links of the task `without`."""
    waiting = aliased(Task)
    blocker = aliased(Task)
    links = await session.execute(
        select(task_blockers.c.task_id, task_blockers.c.blocker_id)
        .join(waiting, waiting.id == task_blockers.c.task_id)
        .join(blocker, blocker.id == task_blockers.c.blocker_id)
        .where(
            waiting.project_id == project_id,
            waiting.archived_at.is_(None),
            blocker.archived_at.is_(None),
            task_blockers.c.task_id != without,
        )
    )
    waits_on: dict[uuid.UUID, set[uuid.UUID]] = {}
    for waiting_id, blocker_id in links:
        waits_on.setdefault(waiting_id, set()).add(blocker_id)
    return waits_on


def _reaches(waits_on: dict[uuid.UUID, set[uuid.UUID]], start: uuid.UUID, goal: uuid.UUID) -> bool:
    """Whether `start` waits on `goal`, directly or through others."""
    seen: set[uuid.UUID] = set()
    todo = [start]
    while todo:
        current = todo.pop()
        if current == goal:
            return True
        if current not in seen:
            seen.add(current)
            todo.extend(waits_on.get(current, ()))
    return False


async def _drop_circles(session: AsyncSession, task: Task, actor: User) -> None:
    """After a restore: the restored task's (and its restored subtasks') own blocker links
    that would now close a circle are dropped, with a history entry. Dropping the restored
    task's own link breaks any circle running through it."""
    subtasks = list(
        await session.scalars(
            select(Task)
            .options(selectinload(Task.blockers).joinedload(Task.project))
            .where(Task.parent_id == task.id, Task.archived_at.is_(None))
        )
    )
    for restored in (task, *subtasks):
        active = [b for b in restored.blockers if b.archived_at is None]
        if not active:
            continue
        waits_on = await _active_links(session, task.project_id, without=restored.id)
        closing = [b for b in active if _reaches(waits_on, b.id, restored.id)]
        if not closing:
            continue
        # The restored task's history is recorded by update_task; its subtasks' here.
        before = None if restored is task else activity.snapshot(restored)
        restored.blockers = [b for b in restored.blockers if b not in closing]
        if before is not None:
            activity.record_changes(session, restored, before, actor)


# --- templates ---------------------------------------------------------------------------


def _in_template(*, include_archived: bool) -> ColumnElement[bool]:
    """The task belongs to a template (one that isn't archived, unless `include_archived`)."""
    templates = select(Project.id).where(Project.is_template)
    if not include_archived:
        templates = templates.where(Project.archived_at.is_(None))
    return Task.project_id.in_(templates)


def _check_template(project: Project) -> None:
    """Only templates that aren't archived are copied from or into."""
    if not project.is_template or project.archived_at is not None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TEMPLATE_INVALID)


async def _top_level_tasks(session: AsyncSession, where: ColumnElement[bool]) -> list[Task]:
    """Top-level tasks that aren't archived, with their active subtasks, in list order."""
    query = (
        select(Task)
        .options(selectinload(Task.active_subtasks))
        .where(where, Task.parent_id.is_(None), Task.archived_at.is_(None))
        .order_by(Task.position, Task.number)
    )
    return list(await session.scalars(query))


async def _copy_tasks(
    session: AsyncSession,
    sources: Sequence[Task],
    project_id: uuid.UUID,
    start: date | None,
    actor: User,
    *,
    keep_dates: bool = False,
    skip_closed: bool = False,
) -> list[uuid.UUID]:
    """Copies tasks with their subtasks into a project, after its last task: title,
    description, estimate, billable and jour fixe; not started, unassigned. Billable "like
    the project" stays that, so the copy follows the project it lands in; only an own yes
    or no is kept.
    With `start`, dates keep their distance from the earliest one among the sources; with
    `keep_dates`, they stay as they are (saving as a template); otherwise they're dropped.
    `skip_closed` leaves out Closed subtasks (finished without doing them, so no work to
    repeat), and their share of the parent's estimate with them. Returns the ids of the
    copied top-level tasks; the caller commits."""

    def subtasks(task: Task) -> list[Task]:
        return [
            subtask
            for subtask in task.active_subtasks
            if not (skip_closed and subtask.status == TaskStatus.CLOSED)
        ]

    everything = [task for source in sources for task in (source, *subtasks(source))]
    if not everything:
        return []
    dates = [d for task in everything for d in (task.start_date, task.due_date) if d]
    shift = (
        timedelta() if keep_dates else (start - min(dates) if start is not None and dates else None)
    )

    def moved(day: date | None) -> date | None:
        if day is None or shift is None:
            return None
        try:
            new = day + shift
        except OverflowError:  # past the year 9999
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TEMPLATE_DATES_INVALID) from None
        # A template's own dates are kept as they are; a new start must keep them in range.
        if not keep_dates and not DATE_MIN <= new <= DATE_MAX:
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TEMPLATE_DATES_INVALID)
        return new

    first_number = await next_number(session, project_id, count=len(everything))
    first_position = await next_position(session, project_id, None)
    ids: list[uuid.UUID] = []
    rows: list[dict[str, object]] = []

    def estimate(source: Task) -> int | None:
        """A top-level task's estimate without the share of the subtasks left out."""
        if source.estimate_minutes is None:
            return None
        kept = subtasks(source)
        left_out = sum(s.estimate_minutes or 0 for s in source.active_subtasks if s not in kept)
        return max(0, source.estimate_minutes - left_out)

    def copy(
        source: Task, parent_id: uuid.UUID | None, position: float, estimate_minutes: int | None
    ) -> uuid.UUID:
        ids.append(uuid.uuid7())  # set here, so subtasks can point to their parent's copy
        rows.append(
            {
                "id": ids[-1],
                "project_id": project_id,
                "parent_id": parent_id,
                "number": first_number + len(rows),
                "position": position,
                "title": source.title,
                "description_md": source.description_md,
                "billable": source.billable,
                "jour_fixe": source.jour_fixe,
                "category_id": source.category_id,
                "estimate_minutes": estimate_minutes,
                "start_date": moved(source.start_date),
                "due_date": moved(source.due_date),
                "created_by_id": actor.id,
            }
        )
        return ids[-1]

    top_level: list[uuid.UUID] = []
    for offset, source in enumerate(sources):
        task_id = copy(source, None, first_position + offset, estimate(source))
        for subtask in subtasks(source):
            copy(subtask, task_id, subtask.position, subtask.estimate_minutes)
        top_level.append(task_id)
    # Bulk inserts, since a flush would insert row by row (it fetches the server defaults).
    # Parents come before their subtasks; `render_nulls` keeps the columns of all rows the
    # same, so they go in one statement.
    await session.execute(insert(Task).execution_options(render_nulls=True), rows)
    await activity.record_created_many(session, ids, actor)
    return top_level


async def create_tasks_from_template(
    session: AsyncSession, data: TaskFromTemplate, actor: User
) -> list[Task]:
    """See TaskFromTemplate; returns the copied top-level tasks (none from an empty
    template). The source must be one template task or one template (not both), of a
    template that isn't archived; the target a project that is neither a template nor
    archived."""
    if (data.template_task_id is None) == (data.template_id is None):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TEMPLATE_INVALID)
    target = await projects.get_project(session, data.project_id)
    if target.is_template or target.archived_at is not None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TEMPLATE_INVALID)
    if data.template_id is not None:
        _check_template(await projects.get_project(session, data.template_id))
        sources = await _top_level_tasks(session, Task.project_id == data.template_id)
    else:
        in_template = _in_template(include_archived=False)
        sources = await _top_level_tasks(session, (Task.id == data.template_task_id) & in_template)
        if not sources:
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TEMPLATE_INVALID)
    copies = await _copy_tasks(session, sources, target.id, data.start_date, actor)
    await session.commit()
    copied = _select_tasks().where(Task.id.in_(copies))
    return list(await session.scalars(copied.order_by(Task.position)))


async def save_project_as_template(
    session: AsyncSession, project_id: uuid.UUID, data: ProjectToTemplate, actor: User
) -> Project:
    """A new template with copies of the project's tasks (see ProjectToTemplate)."""
    project = await projects.get_project(session, project_id)
    if project.is_template:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TEMPLATE_INVALID)
    # Closed tasks were finished without doing them: nothing the next project repeats.
    sources = [
        task
        for task in await _top_level_tasks(session, Task.project_id == project.id)
        if task.status != TaskStatus.CLOSED
    ]
    template = await projects.add_project(
        session,
        ProjectCreate(
            is_template=True,
            name=data.name,
            color=project.color,
            billable_default=project.billable_default,
        ),
    )
    await _copy_tasks(session, sources, template.id, None, actor, keep_dates=True, skip_closed=True)
    await session.commit()
    return await projects.get_project(session, template.id)


async def save_task_as_template(
    session: AsyncSession, task_id: uuid.UUID, data: TaskToTemplate, actor: User
) -> Task:
    """Copies a task (a subtask too) into a template (see TaskToTemplate); returns the
    copy. The target must be a template that isn't archived; the source can't be in one."""
    source = await session.scalar(
        select(Task).options(selectinload(Task.active_subtasks)).where(Task.id == task_id)
    )
    if source is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    if (data.template_id is None) == (data.template_name is None) or (
        await session.scalar(select(Project.is_template).where(Project.id == source.project_id))
    ):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TEMPLATE_INVALID)
    if data.template_id is not None:
        template = await projects.get_project(session, data.template_id)
        _check_template(template)
    else:
        assert data.template_name is not None  # checked above
        template = await projects.add_project(
            session, ProjectCreate(is_template=True, name=data.template_name)
        )
    # The task itself is copied as chosen; only its Closed subtasks stay out.
    [copy_id] = await _copy_tasks(
        session, [source], template.id, None, actor, keep_dates=True, skip_closed=True
    )
    await session.commit()
    return await get_task(session, copy_id)


async def create_project_from_template(
    session: AsyncSession, data: ProjectFromTemplate, actor: User
) -> Project:
    """See ProjectFromTemplate. The new project takes the template's billable default."""
    template = await projects.get_project(session, data.template_id)
    _check_template(template)
    sources = await _top_level_tasks(session, Task.project_id == template.id)
    project = await projects.add_project(
        session,
        ProjectCreate(
            customer_id=data.customer_id,
            name=data.name,
            color=data.color,
            billable_default=template.billable_default,
        ),
    )
    await _copy_tasks(session, sources, project.id, data.start_date, actor)
    if get_settings().jour_fixe and not any(source.jour_fixe for source in sources):
        await add_jour_fixe_task(session, project, actor)
    await session.commit()
    return await projects.get_project(session, project.id)


async def create_project(session: AsyncSession, data: ProjectCreate, actor: User) -> Project:
    """A new project; with JOUR_FIXE, a customer's project starts with its "Jour fixe"
    task."""
    project = await projects.add_project(session, data)
    if not project.is_template and get_settings().jour_fixe:
        await add_jour_fixe_task(session, project, actor)
    await session.commit()
    return await projects.get_project(session, project.id)


async def add_jour_fixe_task(session: AsyncSession, project: Project, actor: User) -> None:
    """The project's "Jour fixe" task, where its share of a jour fixe is booked (billable
    like the project). Without committing."""
    await add_task(
        session,
        TaskCreate(project_id=project.id, title=JOUR_FIXE_TITLE, jour_fixe=True),
        actor,
    )


async def next_number(session: AsyncSession, project_id: uuid.UUID, count: int = 1) -> int:
    """Hands out the project's next task number (with `count`, that many in a row; returns
    the first). The row lock of the UPDATE serializes concurrent creates, so two tasks
    never get the same number."""
    number = await session.scalar(
        update(Project)
        .where(Project.id == project_id)
        .values(next_task_number=Project.next_task_number + count)
        .returning(Project.next_task_number - count)
    )
    assert number is not None  # the project was loaded just before
    return number


async def next_position(
    session: AsyncSession, project_id: uuid.UUID, parent_id: uuid.UUID | None
) -> float:
    """After the last task on the same level (top-level tasks, or the parent's subtasks)."""
    siblings = select(func.max(Task.position)).where(Task.project_id == project_id)
    siblings = siblings.where(
        Task.parent_id.is_(None) if parent_id is None else Task.parent_id == parent_id
    )
    last = await session.scalar(siblings)
    return 1.0 if last is None else last + 1.0
