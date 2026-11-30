"""The MCP endpoint's tools: a few narrow actions for Claude, run as the person whose token
it uses. They only return what an action needs: task lists show keys, titles, statuses, due
dates and project names; one task in full adds its description, people and time; the time
report has hours and amounts (internal costs for admins only); time entries show task,
day, times, note, whether billable and their saved hourly rate. Projects and customers
show their hourly rates; admins can change them (for new time). Absences show who is
away when, as vacation, other or just "away" (never whether someone is sick, never
their notes). Changes to time entries and absences are always the caller's own, also
for admins. Your own appointments from your Google Calendar (when connected) show only
title, day and times, never descriptions, places or who else is invited. Never comments,
chats, cost rates or customer details beyond the name and rate. Every change is marked
"über Claude" in the history.
See docs/mcp.md."""

import re
import uuid
from collections.abc import Awaitable, Callable
from contextlib import AbstractAsyncContextManager
from datetime import date, datetime, time
from typing import Annotated, Any, Literal, cast
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from mcp.server import MCPServer
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import ColumnElement, Select, String, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.capacity import service as capacity
from kapok.capacity.models import Absence, AbsenceKind
from kapok.capacity.schemas import AbsenceCreate, AbsenceUpdate, PartialDay
from kapok.changes import CLAUDE, made_via
from kapok.config import get_settings
from kapok.customers import service as customers
from kapok.customers.models import Customer
from kapok.customers.schemas import CustomerUpdate
from kapok.dates import local_date, local_today
from kapok.files.storage import get_storage
from kapok.google_calendar import events as calendar_events
from kapok.google_calendar import service as calendar
from kapok.project_notes import service as project_notes
from kapok.projects import service as projects
from kapok.projects.models import BudgetPeriod, Project
from kapok.projects.schemas import ProjectUpdate
from kapok.reports import service as reports
from kapok.reports.schemas import TimeTotals
from kapok.tasks import service as tasks
from kapok.tasks.models import OPEN_STATUSES, Task, TaskStatus
from kapok.tasks.schemas import TaskCreate, TaskMove, TaskUpdate
from kapok.time_entries import service as time_entries
from kapok.time_entries.models import TimeEntry
from kapok.time_entries.schemas import (
    JourFixeBooking,
    JourFixePart,
    TimeEntryCreate,
    TimeEntryUpdate,
    TimerStart,
)
from kapok.users.models import User, UserRole

SEARCH_LIMIT = 10
MY_TASKS_LIMIT = 50
CREATE_LIMIT = 20
ENTRIES_LIMIT = 300
# Longest range of appointments read at once (as in the app).
APPOINTMENT_DAYS = 42

# What a tool tells Claude when the app refuses (error codes of the services). English,
# for the model; the app's own texts stay in the frontend.
ERROR_TEXT = {
    "task_not_found": "No task with that key.",
    "project_not_found": "No project with that key.",
    "time_entry_task_invalid": "That task can't take time.",
    "time_entry_task_template": "Tasks in templates can't take time.",
    "time_entry_no_running_timer": "No timer is running.",
    "time_entry_locked": "That month is invoiced and locked; time can't be changed there.",
    "project_month_locked": "That month is invoiced and locked.",
    "task_dates_invalid": "The due date is before the task's start date.",
    "task_assignee_invalid": "An assignee isn't an active teammate.",
    "task_parent_invalid": (
        "The parent must be an active top-level task of the same project (another one than "
        "the task itself)."
    ),
    "task_move_invalid": "Archived tasks, templates and archived projects can't be moved.",
    "task_move_has_subtasks": "A task with subtasks can't become a subtask.",
    "task_move_repeats": "A repeating task can't become a subtask; stop the series first.",
    "task_date_out_of_range": "Dates must lie in the years 2000 to 2099.",
    "task_estimate_over_parent": (
        "The subtasks' estimates would exceed their parent's; change the parent's first."
    ),
    "time_entry_not_found": "No time entry with that id.",
    "time_entry_forbidden": "Only your own time entries can be changed here.",
    "time_entry_running": "A running timer can only change its task and note; stop it first.",
    "absence_overlaps": (
        "That person is already away at that time; change or delete that absence first "
        "(other people may be away at the same time)."
    ),
    "absence_not_found": "No absence with that id.",
    "absence_dates_invalid": "The dates or times don't fit (the end is before the start).",
    "capacity_forbidden": "Only your own absences can be entered or changed here.",
    "capacity_range_too_long": "At most a year at a time.",
    "time_entry_jour_fixe_over": "The shares add up to more than the whole jour fixe.",
    "time_entry_jour_fixe_rest_missing": "Name the project that takes the rest.",
    "time_entry_jour_fixe_task_invalid": "That project has no jour fixe task to book on.",
}

# Highest hourly rate accepted (as in the app): catches typos.
MAX_RATE_EUR = 100_000

type SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]
# Who is calling: the person of the request's token (see auth.py), or None.
type CallerResolver = Callable[[Context, AsyncSession], Awaitable[User | None]]


class TaskInfo(BaseModel):
    """A task as Claude sees it: just enough to name and pick it."""

    key: str
    title: str
    status: TaskStatus
    due_date: date | None
    project: str


class SubtaskInfo(BaseModel):
    key: str
    title: str
    status: TaskStatus
    due_date: date | None


class TaskDetail(BaseModel):
    """One task in full, without its comments and chat."""

    key: str
    title: str
    status: TaskStatus
    project: str
    customer: str | None
    description: str
    start_date: date | None
    due_date: date | None
    assignees: list[str]
    billable: bool
    # The task's total, like on its page: its own, which covers its subtasks', or
    # without one theirs added up.
    estimate_minutes: int | None
    logged_minutes: int
    parent: str | None
    subtasks: list[SubtaskInfo]
    blocked_by: list[str]


class Hours(BaseModel):
    total_minutes: int
    billable_minutes: int
    # Billable minutes times each entry's saved rate.
    billable_value_eur: float
    # Billable time saved without a rate, missing from billable_value_eur.
    unrated_billable_minutes: int
    # Admins only (empty for everyone else): what all the time cost internally, and the
    # time of people without a cost rate, missing from that cost.
    cost_eur: float | None
    uncosted_minutes: int | None


class CustomerHours(Hours):
    customer: str


class ProjectHours(Hours):
    project_key: str
    project: str
    customer: str
    budget_minutes: int | None
    budget_period: BudgetPeriod
    # Against the budget: all time, or for a monthly budget the report's last month.
    budget_used_minutes: int
    # All time ever logged on the project, and the sum of its task estimates.
    logged_minutes_all_time: int
    estimate_minutes: int | None


class PersonHours(Hours):
    person: str


class TimeReportInfo(BaseModel):
    date_from: date
    date_to: date
    totals: Hours
    by_customer: list[CustomerHours]
    by_project: list[ProjectHours]
    by_person: list[PersonHours]


class ProjectInfo(BaseModel):
    """A project with what its time is billed at."""

    key: str
    name: str
    # The rate new time on it gets: its own, else its customer's; empty when neither has one.
    hourly_rate_eur: float | None
    # Whether that's the project's own rate (else the customer's).
    own_rate: bool
    # New tasks are billable unless set otherwise per task.
    billable_default: bool


class ProjectNoteInfo(BaseModel):
    """One note: its title and text (Markdown), pinned ones first."""

    title: str
    text: str
    pinned: bool
    updated: date


class ProjectNotes(BaseModel):
    """A project's notes (links to documents, contacts, agreements)."""

    key: str
    name: str
    customer: str | None
    notes: list[ProjectNoteInfo]


class LoggedTime(BaseModel):
    task: str
    date: date
    minutes: int


class JourFixeShare(BaseModel):
    project: str
    task: str
    minutes: int


class BookedJourFixe(BaseModel):
    date: date
    total_minutes: int
    shares: list[JourFixeShare]


class AppointmentInfo(BaseModel):
    """One of your appointments, to book time on: never its description, place or the
    other people invited."""

    id: str
    title: str
    date: date
    start: str
    end: str
    minutes: int
    booked: bool
    # For a repeating appointment: the task its last occurrence was booked on.
    suggested_task: str | None


class Timer(BaseModel):
    task: str
    running: bool
    minutes: int | None


class NewTask(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    description: Annotated[str, Field(max_length=20_000)] = ""
    due_date: date | None = None
    # Teammates by name ("Anna" or "Anna Schmidt"); each must match exactly one person.
    assignees: list[str] = []


class CreatedTask(BaseModel):
    key: str
    title: str


class StatusChange(BaseModel):
    task: str
    status: TaskStatus


class TimeEntryInfo(BaseModel):
    """One time entry: whose, on what, when, how long and what for (no rates)."""

    id: uuid.UUID
    person: str
    task: str
    task_title: str
    project: str
    date: date
    # Empty while the timer runs.
    minutes: int | None
    # Local clock times, when known (timers; entries logged with a start time).
    start: str | None
    end: str | None
    note: str
    billable: bool
    # The rate the entry was saved with (a later rate change doesn't touch it).
    hourly_rate_eur: float | None
    running: bool
    # In an invoiced month: can't be changed.
    locked: bool


class TimeEntries(BaseModel):
    entries: list[TimeEntryInfo]
    total_minutes: int
    # More entries matched than are listed (narrow the range or filters).
    truncated: bool


class RunningTimer(BaseModel):
    task: str
    task_title: str
    started: str
    minutes_so_far: int
    note: str


class TaskChange(BaseModel):
    task: str
    changed: list[str]


class AbsenceHours(BaseModel):
    """A day of an absence that is off only for some hours (local clock times)."""

    date: date
    start: str
    end: str


class AbsenceInfo(BaseModel):
    """Who is away when. Sick days show as "away", so health never reaches Claude; notes
    are left out for the same reason."""

    id: uuid.UUID
    person: str
    kind: Literal["vacation", "other", "away"]
    start_date: date
    end_date: date
    # The days off only for some hours; every other day of the range is off entirely.
    hours: list[AbsenceHours]


def absence_info(absence: Absence) -> AbsenceInfo:
    return AbsenceInfo(
        id=absence.id,
        person=absence.user.name,
        kind="away" if absence.kind == AbsenceKind.SICK else absence.kind.value,
        start_date=absence.start_date,
        end_date=absence.end_date,
        hours=[
            AbsenceHours(
                date=date.fromisoformat(part["date"]), start=part["start"], end=part["end"]
            )
            for part in absence.partial_days
        ],
    )


class CustomerInfo(BaseModel):
    name: str
    # Its projects' rate unless a project has its own.
    hourly_rate_eur: float | None
    projects: list[ProjectInfo]


class RateChange(BaseModel):
    """The rate set, and what new time on the project (or the customer's projects) gets."""

    customer: str | None
    project_key: str | None
    hourly_rate_eur: float | None
    # For a project: the rate its new time gets (its own, else its customer's).
    effective_hourly_rate_eur: float | None


READ = ToolAnnotations(read_only_hint=True, open_world_hint=False)
WRITE = ToolAnnotations(read_only_hint=False, destructive_hint=False, open_world_hint=False)

DURATION = re.compile(
    r"^\s*(?:(?P<h>\d+):(?P<m>[0-5]\d)|(?P<hours>\d+(?:[.,]\d+)?)\s*h?|(?P<mins>\d+)\s*m(?:in)?)\s*$",
    re.IGNORECASE,
)


def parse_duration(text: str) -> int:
    """Minutes from "1:30", "1,5", "2h", "1.5h" or "90m"."""
    match = DURATION.match(text)
    if match is None:
        raise ToolError('Give the duration like "1:30", "1,5h" or "90m".')
    if match["h"] is not None:
        minutes = int(match["h"]) * 60 + int(match["m"])
    elif match["mins"] is not None:
        minutes = int(match["mins"])
    else:
        minutes = round(float(match["hours"].replace(",", ".")) * 60)
    if not 1 <= minutes <= 24 * 60:
        raise ToolError("The duration must be between 1 minute and 24 hours.")
    return minutes


def parse_estimate(text: str) -> int:
    """Minutes of an estimate: like a duration, but also longer than a day ("40h")."""
    match = DURATION.match(text)
    if match is None:
        raise ToolError('Give the estimate like "4h", "1:30" or "90m".')
    if match["h"] is not None:
        minutes = int(match["h"]) * 60 + int(match["m"])
    elif match["mins"] is not None:
        minutes = int(match["mins"])
    else:
        minutes = round(float(match["hours"].replace(",", ".")) * 60)
    if not 1 <= minutes <= 600_000:
        raise ToolError("The estimate must be between 1 minute and 10,000 hours.")
    return minutes


def task_info(task: Task) -> TaskInfo:
    return TaskInfo(
        key=task.key,
        title=task.title,
        status=task.status,
        due_date=task.due_date,
        project=task.project.name,
    )


def task_detail(task: Task) -> TaskDetail:
    project = task.project
    return TaskDetail(
        key=task.key,
        title=task.title,
        status=task.status,
        project=project.name,
        customer=project.customer.name if project.customer else None,
        description=task.description_md,
        start_date=task.start_date,
        due_date=task.due_date,
        assignees=sorted(user.name for user in task.assignees),
        billable=task.billable_effective,
        estimate_minutes=task.estimate_total_minutes,
        logged_minutes=task.logged_total_minutes,
        parent=f"{project.key}-{task.parent.number}" if task.parent else None,
        subtasks=[
            SubtaskInfo(
                key=f"{project.key}-{subtask.number}",
                title=subtask.title,
                status=subtask.status,
                due_date=subtask.due_date,
            )
            for subtask in sorted(task.active_subtasks, key=lambda subtask: subtask.number)
        ],
        blocked_by=[blocker.key for blocker in task.blocked_by],
    )


def eur(cents: int | None) -> float | None:
    return None if cents is None else cents / 100


def project_info(project: Project) -> ProjectInfo:
    """`project.customer` must be loaded."""
    return ProjectInfo(
        key=project.key,
        name=project.name,
        hourly_rate_eur=eur(project.effective_hourly_rate_cents),
        own_rate=project.hourly_rate_cents is not None,
        billable_default=project.billable_default,
    )


def _hours(totals: TimeTotals) -> dict[str, Any]:
    return {
        "total_minutes": totals.total_minutes,
        "billable_minutes": totals.billable_minutes,
        "billable_value_eur": totals.billable_value_cents / 100,
        "unrated_billable_minutes": totals.unrated_billable_minutes,
        "cost_eur": None if totals.cost_cents is None else totals.cost_cents / 100,
        "uncosted_minutes": totals.uncosted_minutes,
    }


def build_server(open_session: SessionFactory, resolve_caller: CallerResolver) -> MCPServer:
    """The MCP server. `open_session` gives a database session per call, `resolve_caller`
    the person it runs as (both swapped in tests)."""
    jour_fixe = get_settings().jour_fixe
    mcp = MCPServer(
        "kapok",
        instructions=(
            "Project management in kapok: log, list, correct and delete time, run the "
            "timer, book your Google Calendar appointments as time, "
            + ("split a jour fixe across projects, " if jour_fixe else "")
            + "create and edit "
            "tasks and set their status, read a task in full, list "
            "teammates and customers, report hours and amounts, read hourly rates "
            "(admins: change them), and see and enter absences (vacation and other; "
            "never sickness), as the person whose "
            'token is used. Tasks are named by key (e.g. "WEB-12"); find them with '
            "search_tasks or my_open_tasks first. Amounts are in EUR."
        ),
    )

    async def run[T](ctx: Context, action: Callable[[AsyncSession, User], Awaitable[T]]) -> T:
        """Runs `action` as the caller, its changes marked as made through Claude; the
        app's refusals come back as tool errors Claude can read."""
        async with open_session() as session:
            caller = await resolve_caller(ctx, session)
            if caller is None:
                raise ToolError("Not signed in: the access token is missing or revoked.")
            try:
                with made_via(CLAUDE):
                    return await action(session, caller)
            except HTTPException as error:
                # api_error's detail is {"code": "<feature>_<problem>"}.
                detail = cast(dict[str, object], error.detail)
                code = str(detail.get("code"))
                raise ToolError(ERROR_TEXT.get(code, f"The app refused: {code}.")) from None

    async def task_by_key(session: AsyncSession, key: str) -> Task:
        task = await tasks.get_task_by_key(session, key)
        project = task.project
        if task.archived_at is not None or project.archived_at is not None or project.is_template:
            raise ToolError("No task with that key.")
        return task

    async def destination(session: AsyncSession, move_to: str) -> TaskMove:
        """Where update_task's `move_to` points: under a top-level task, or to a project's
        top level."""
        if tasks.TASK_KEY.match(move_to):
            parent = await task_by_key(session, move_to)
            return TaskMove(project_id=parent.project_id, parent_id=parent.id)
        project = await projects.get_project_by_key(session, move_to)
        return TaskMove(project_id=project.id)

    @mcp.tool(annotations=READ)
    async def search_tasks(query: str, ctx: Context) -> list[TaskInfo]:
        """Finds tasks by key ("WEB-12", or "WEB-1" for WEB-1, WEB-10, ...) or by words in
        the title. Up to 10: the exact key first, then open ones. Archived tasks and templates
        are left out."""

        async def action(session: AsyncSession, _caller: User) -> list[TaskInfo]:
            words = query.split()
            if not words:
                return []
            key = tasks.TASK_KEY.match(query.strip())
            matches = [Task.title.ilike(f"%{_escape(word)}%", escape="\\") for word in words]
            title = matches[0]
            for match in matches[1:]:
                title = title & match
            conditions = [title]
            order: list[ColumnElement[Any]] = [
                Task.status.in_(OPEN_STATUSES).desc(),
                Task.number.asc(),
            ]
            if key is not None:
                project_key, number = key.group(1).upper(), key.group(2)
                conditions.append(
                    (Project.key == project_key) & Task.number.cast(String).like(f"{number}%")
                )
                # The exact key first, so the prefix's other matches can't push it out.
                exact = (Project.key == project_key) & (Task.number == int(number))
                order.insert(0, exact.desc())
            found = await session.scalars(
                _listable().where(or_(*conditions)).order_by(*order).limit(SEARCH_LIMIT)
            )
            return [task_info(task) for task in found]

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def my_open_tasks(ctx: Context) -> list[TaskInfo]:
        """Your open tasks (not started or in progress), soonest due date first. Up to 50."""

        async def action(session: AsyncSession, caller: User) -> list[TaskInfo]:
            found = await session.scalars(
                _listable()
                .where(Task.assignees.any(User.id == caller.id), Task.status.in_(OPEN_STATUSES))
                .order_by(Task.due_date.asc().nulls_last(), Project.key, Task.number)
                .limit(MY_TASKS_LIMIT)
            )
            return [task_info(task) for task in found]

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def get_task(task_key: str, ctx: Context) -> TaskDetail:
        """One task in full: description, customer, dates, assignees, whether it's
        billable, estimate and logged minutes (with its subtasks), parent, subtasks,
        blockers and since when it waits (customer/internal). Comments aren't included."""

        async def action(session: AsyncSession, _caller: User) -> TaskDetail:
            return task_detail(await task_by_key(session, task_key))

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def time_report(
        date_from: date,
        date_to: date,
        ctx: Context,
        customer: str | None = None,
        project_key: str | None = None,
        person: str | None = None,
    ) -> TimeReportInfo:
        """Hours and amounts of the stopped time entries from `date_from` to `date_to`
        (both included): totals, and per customer, project and person. Optionally only
        one customer (by name), project (by key) or person (by name). Per project also
        its budget, all time ever logged and its estimate. Internal costs (`cost_eur`)
        only for admins; empty otherwise. Running timers don't count yet."""
        if date_from > date_to:
            raise ToolError("date_from is after date_to.")

        async def action(session: AsyncSession, caller: User) -> TimeReportInfo:
            customer_ids = [(await _customer(session, customer)).id] if customer else []
            project_ids = []
            if project_key:
                project = await projects.get_project_by_key(session, project_key)
                project_ids = [project.id]
            user_ids = []
            if person:
                people = list(await session.scalars(select(User)))
                user_ids = [_teammate(people, person).id]
            report = await reports.time_report(
                session,
                reports.EntryFilters(
                    date_from=date_from,
                    date_to=date_to,
                    user_ids=user_ids,
                    project_ids=project_ids,
                    customer_ids=customer_ids,
                ),
                with_costs=caller.role == UserRole.ADMIN,
            )
            return TimeReportInfo(
                date_from=date_from,
                date_to=date_to,
                totals=Hours(**_hours(report.totals)),
                by_customer=[
                    CustomerHours(customer=row.customer.name, **_hours(row))
                    for row in report.by_customer
                ],
                by_project=[
                    ProjectHours(
                        project_key=row.project.key,
                        project=row.project.name,
                        customer=row.customer.name,
                        budget_minutes=row.budget_minutes,
                        budget_period=row.budget_period,
                        budget_used_minutes=row.budget_used_minutes,
                        logged_minutes_all_time=row.logged_minutes,
                        estimate_minutes=row.estimate_minutes,
                        **_hours(row),
                    )
                    for row in report.by_project
                ],
                by_person=[
                    PersonHours(person=row.user.name, **_hours(row)) for row in report.by_user
                ],
            )

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def list_projects(ctx: Context) -> list[ProjectInfo]:
        """The active projects: key and name (to create tasks in), the hourly rate new time
        on each gets (its own, else its customer's) and whether new tasks are billable."""

        async def action(session: AsyncSession, _caller: User) -> list[ProjectInfo]:
            return [project_info(project) for project in await _active_projects(session)]

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def get_project_notes(project_key: str, ctx: Context) -> ProjectNotes:
        """A project's notes by key (e.g. "WEB"): links to its documents (Google Drive
        and others), contacts and agreements the team keeps there, each note with its title
        and text in Markdown, pinned ones first, then the newest."""

        async def action(session: AsyncSession, _caller: User) -> ProjectNotes:
            project = await projects.get_project_by_key(session, project_key)
            return ProjectNotes(
                key=project.key,
                name=project.name,
                customer=project.customer.name if project.customer else None,
                notes=[
                    ProjectNoteInfo(
                        title=note.title,
                        text=note.body_md,
                        pinned=note.pinned,
                        updated=local_date(note.updated_at),
                    )
                    for note in await project_notes.list_notes(session, project.id)
                ],
            )

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def log_time(
        task_key: str,
        duration: str,
        ctx: Context,
        work_date: date | None = None,
        note: Annotated[str, Field(max_length=2000)] = "",
        start_time: time | None = None,
        billable: bool | None = None,
    ) -> LoggedTime:
        """Logs time for you on a task. `duration` like "1:30", "1,5h" or "90m";
        `work_date` defaults to today; `note` says what was done; `start_time` (local, e.g.
        "09:30") keeps when it started; `billable` overrides the task's flag for this
        entry."""
        minutes = parse_duration(duration)

        async def action(session: AsyncSession, caller: User) -> LoggedTime:
            task = await task_by_key(session, task_key)
            entry = await time_entries.create_entry(
                session,
                TimeEntryCreate(
                    task_id=task.id,
                    work_date=work_date or local_today(),
                    duration_minutes=minutes,
                    start_time=start_time,
                    note=note,
                    billable=billable,
                ),
                caller,
            )
            return LoggedTime(task=task.key, date=entry.work_date, minutes=minutes)

        return await run(ctx, action)

    # Only where a jour fixe is split across projects (JOUR_FIXE).
    if jour_fixe:

        @mcp.tool(annotations=WRITE)
        async def book_jour_fixe(
            total: str,
            shares: dict[str, str],
            ctx: Context,
            rest_project: str | None = None,
            work_date: date | None = None,
        ) -> BookedJourFixe:
            """Books a jour fixe (team meeting) for you, split across projects, as kapok's
            "Jour fixe" in the time dialog does. `total` is the whole meeting ("1:00");
            `shares` each project's part by project key ({"WEB": "15m"}), booked on that
            project's jour fixe task (an open retainer's before the project's own). What's left
            of the total goes to `rest_project`'s (default: the project "Intern"). All or
            nothing, without notes; `work_date` defaults to today."""
            whole = parse_duration(total)
            parts = {key.strip().upper(): parse_duration(share) for key, share in shares.items()}

            async def action(session: AsyncSession, caller: User) -> BookedJourFixe:
                current = await _jour_fixe_tasks(session)

                def task_of(key: str) -> Task:
                    task = current.get(key.strip().upper())
                    if task is None:
                        raise ToolError(f"{key} has no jour fixe task to book on.")
                    return task

                rest = None
                if whole > sum(parts.values()):
                    if rest_project is not None:
                        rest = task_of(rest_project)
                    else:
                        rest = next(
                            (t for t in current.values() if t.project.name.lower() == "intern"),
                            None,
                        )
                        if rest is None:
                            raise ToolError("Name the project that takes the rest (rest_project).")
                entries = await time_entries.book_jour_fixe(
                    session,
                    JourFixeBooking(
                        work_date=work_date or local_today(),
                        total_minutes=whole,
                        parts=[
                            JourFixePart(task_id=task_of(key).id, duration_minutes=minutes)
                            for key, minutes in parts.items()
                        ],
                        rest_task_id=rest.id if rest is not None else None,
                    ),
                    caller,
                )
                return BookedJourFixe(
                    date=work_date or local_today(),
                    total_minutes=whole,
                    shares=[
                        JourFixeShare(
                            project=entry.task.project.key,
                            task=entry.task.key,
                            minutes=entry.duration_minutes or 0,  # booked, never running
                        )
                        for entry in entries
                    ],
                )

            return await run(ctx, action)

    async def appointments_of(
        session: AsyncSession, caller: User, date_from: date, date_to: date
    ) -> list[calendar_events.Appointment]:
        if date_to < date_from or (date_to - date_from).days >= APPOINTMENT_DAYS:
            raise ToolError("At most 6 weeks at a time, the end not before the start.")
        read = await calendar_events.list_appointments(session, caller, date_from, date_to)
        if not read.connected:
            raise ToolError(
                "Your Google Calendar isn't connected; connect it in kapok's timesheet."
            )
        if read.error == calendar.RECONNECT:
            raise ToolError(
                "kapok's access to your Google Calendar ended; connect it again in kapok's "
                "timesheet."
            )
        if read.error is not None:
            raise ToolError("Your Google Calendar couldn't be read; try again in a moment.")
        return read.appointments

    @mcp.tool(annotations=ToolAnnotations(read_only_hint=True, open_world_hint=True))
    async def list_appointments(
        ctx: Context, date_from: date | None = None, date_to: date | None = None
    ) -> list[AppointmentInfo]:
        """Your appointments from your Google Calendar (timed ones you're at; not all-day
        ones, absences or invitations you declined or haven't answered), to book time on.
        Both dates default to today; at most 6 weeks. Shows whether each is booked
        already and, for a repeating one, the task its last occurrence was booked on.
        Book one with book_appointment."""

        async def action(session: AsyncSession, caller: User) -> list[AppointmentInfo]:
            today = local_today()
            found = await appointments_of(
                session, caller, date_from or today, date_to or date_from or today
            )
            return [
                AppointmentInfo(
                    id=appointment.id,
                    title=appointment.title,
                    date=appointment.work_date,
                    start=appointment.start.strftime("%H:%M"),
                    end=appointment.end.strftime("%H:%M"),
                    minutes=appointment.minutes,
                    booked=bool(appointment.entry_ids),
                    suggested_task=(
                        appointment.suggested_task.key if appointment.suggested_task else None
                    ),
                )
                for appointment in found
            ]

        return await run(ctx, action)

    @mcp.tool(annotations=ToolAnnotations(destructive_hint=False, open_world_hint=True))
    async def book_appointment(
        appointment_id: Annotated[str, Field(min_length=1, max_length=1024)],
        work_date: date,
        ctx: Context,
        task_key: str | None = None,
        note: Annotated[str, Field(max_length=2000)] | None = None,
    ) -> LoggedTime:
        """Books one of your appointments (an id and its day from list_appointments) as
        your time: its start and length as in your calendar, its title as the note unless
        you give one. `task_key` defaults to the task its series was booked on last; to
        book on a new task, make it with create_tasks first. Refused when it's booked
        already."""

        async def action(session: AsyncSession, caller: User) -> LoggedTime:
            found = await appointments_of(session, caller, work_date, work_date)
            appointment = next((a for a in found if a.id == appointment_id), None)
            if appointment is None:
                raise ToolError("No appointment with that id on that day.")
            if appointment.entry_ids:
                raise ToolError("That appointment is booked already.")
            if appointment.minutes == 0:
                raise ToolError("That appointment takes no time.")
            if task_key is not None:
                task = await task_by_key(session, task_key)
            elif appointment.suggested_task is not None:
                task = await task_by_key(session, appointment.suggested_task.key)
            else:
                raise ToolError("Name the task to book it on (task_key).")
            entry = await time_entries.create_entry(
                session,
                TimeEntryCreate(
                    task_id=task.id,
                    work_date=appointment.work_date,
                    duration_minutes=appointment.minutes,
                    start_time=appointment.start.time(),
                    note=appointment.title if note is None else note,
                    calendar_event_id=appointment.id,
                    calendar_series_id=appointment.series_id,
                ),
                caller,
            )
            return LoggedTime(task=task.key, date=entry.work_date, minutes=appointment.minutes)

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def start_timer(
        task_key: str, ctx: Context, note: Annotated[str, Field(max_length=2000)] = ""
    ) -> Timer:
        """Starts your timer on a task (a running one is stopped first; see
        current_timer)."""

        async def action(session: AsyncSession, caller: User) -> Timer:
            task = await task_by_key(session, task_key)
            await time_entries.start_timer(session, TimerStart(task_id=task.id, note=note), caller)
            return Timer(task=task.key, running=True, minutes=None)

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def stop_timer(ctx: Context) -> Timer:
        """Stops your running timer."""

        async def action(session: AsyncSession, caller: User) -> Timer:
            entry = await time_entries.stop_timer(session, caller)
            return Timer(task=entry.task.key, running=False, minutes=entry.duration_minutes)

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def create_tasks(
        project_key: str,
        new_tasks: Annotated[list[NewTask], Field(min_length=1, max_length=CREATE_LIMIT)],
        ctx: Context,
        parent_key: str | None = None,
    ) -> list[CreatedTask]:
        """Creates up to 20 tasks at the end of a project's list, with optional
        description, due date and assignees (teammates by name). With `parent_key` (a
        top-level task of that project) they become its subtasks."""

        async def action(session: AsyncSession, caller: User) -> list[CreatedTask]:
            project = await projects.get_project_by_key(session, project_key)
            if project.archived_at is not None or project.is_template:
                raise ToolError("No project with that key.")
            parent_id = None if parent_key is None else (await task_by_key(session, parent_key)).id
            team = list(await session.scalars(select(User).where(User.active)))
            # Every name is checked before the first task is created.
            assignees = [[_teammate(team, name).id for name in new.assignees] for new in new_tasks]
            created = await tasks.create_tasks(
                session,
                [
                    TaskCreate(
                        project_id=project.id,
                        parent_id=parent_id,
                        title=new.title,
                        description_md=new.description,
                        due_date=new.due_date,
                        assignee_ids=ids,
                    )
                    for new, ids in zip(new_tasks, assignees, strict=True)
                ],
                created_by=caller,
            )
            return [CreatedTask(key=task.key, title=task.title) for task in created]

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def set_task_status(
        task_key: str,
        status: Literal["not_started", "in_progress", "paused", "done", "closed"],
        ctx: Context,
    ) -> StatusChange:
        """Sets a task's status. "paused": work stopped for now (e.g. waiting on the
        customer), still open; "done": the work was done; "closed": finished without doing
        it (obsolete, cancelled, duplicate)."""

        async def action(session: AsyncSession, caller: User) -> StatusChange:
            task = await task_by_key(session, task_key)
            updated = await tasks.update_task(
                session, task.id, TaskUpdate(status=TaskStatus(status)), caller
            )
            return StatusChange(task=updated.key, status=updated.status)

        return await run(ctx, action)

    async def own_entry(session: AsyncSession, entry_id: uuid.UUID, caller: User) -> None:
        """Claude changes only the caller's own entries: also an admin's Claude leaves
        everyone else's to the app (a mix-up of names, or text read elsewhere, can't
        touch someone else's time)."""
        entry = await session.get(TimeEntry, entry_id)
        if entry is None or entry.archived_at is not None:
            raise ToolError("No time entry with that id.")
        if entry.user_id != caller.id:
            raise ToolError(ERROR_TEXT["time_entry_forbidden"])

    def clock(moment: datetime | None) -> str | None:
        if moment is None:
            return None
        return moment.astimezone(ZoneInfo(get_settings().time_zone)).strftime("%H:%M")

    def entry_info(entry: TimeEntry) -> TimeEntryInfo:
        return TimeEntryInfo(
            id=entry.id,
            person=entry.user.name,
            task=entry.task.key,
            task_title=entry.task.title,
            project=entry.task.project.name,
            date=entry.work_date,
            minutes=entry.duration_minutes,
            start=clock(entry.started_at),
            end=clock(entry.ended_at),
            note=entry.note,
            billable=entry.billable,
            hourly_rate_eur=eur(entry.hourly_rate_cents),
            running=entry.running,
            locked=entry.locked,
        )

    @mcp.tool(annotations=READ)
    async def list_time_entries(
        date_from: date,
        date_to: date,
        ctx: Context,
        person: str | None = None,
        project_key: str | None = None,
        task_key: str | None = None,
    ) -> TimeEntries:
        """Single time entries from `date_from` to `date_to` (both included), newest first:
        id, task, day, minutes, start and end (when known), note, billable, the hourly rate
        it was saved with, running, and
        whether the month is invoiced (locked). Yours, or a teammate's (`person`, by name);
        optionally only one project (key) or task (key). Up to 300; use the ids to change
        or delete entries."""
        if date_from > date_to:
            raise ToolError("date_from is after date_to.")

        async def action(session: AsyncSession, caller: User) -> TimeEntries:
            who = caller
            if person:
                who = _teammate(list(await session.scalars(select(User))), person)
            project_ids = []
            if project_key:
                project_ids = [(await projects.get_project_by_key(session, project_key)).id]
            task_id = None if task_key is None else (await task_by_key(session, task_key)).id
            found = await time_entries.list_entries(
                session,
                user_ids=[who.id],
                task_id=task_id,
                project_ids=project_ids,
                date_from=date_from,
                date_to=date_to,
            )
            return TimeEntries(
                entries=[entry_info(entry) for entry in found[:ENTRIES_LIMIT]],
                total_minutes=sum(entry.duration_minutes or 0 for entry in found),
                truncated=len(found) > ENTRIES_LIMIT,
            )

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def current_timer(ctx: Context) -> RunningTimer | None:
        """Your running timer (task, when it started, minutes so far), or nothing. Check
        before start_timer: starting stops a running one."""

        async def action(session: AsyncSession, caller: User) -> RunningTimer | None:
            entry = await time_entries.get_running(session, caller)
            if entry is None or entry.started_at is None:
                return None
            elapsed = datetime.now(entry.started_at.tzinfo) - entry.started_at
            return RunningTimer(
                task=entry.task.key,
                task_title=entry.task.title,
                started=f"{local_date(entry.started_at):%Y-%m-%d} {clock(entry.started_at)}",
                minutes_so_far=max(0, round(elapsed.total_seconds() / 60)),
                note=entry.note,
            )

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def update_time_entry(
        entry_id: uuid.UUID,
        ctx: Context,
        task_key: str | None = None,
        work_date: date | None = None,
        duration: str | None = None,
        note: Annotated[str | None, Field(max_length=2000)] = None,
        billable: bool | None = None,
        start_time: time | None = None,
    ) -> TimeEntryInfo:
        """Changes one of your own time entries, by id from list_time_entries (others',
        also for admins, only in the app): another task (it takes that task's billable
        flag and rate), day, duration ("1:30", "1,5h", "90m"), note, billable or start
        time (local, e.g. "09:30"; the end follows from the duration). Only what's given
        changes. Invoiced months can't be changed."""
        minutes = None if duration is None else parse_duration(duration)

        async def action(session: AsyncSession, caller: User) -> TimeEntryInfo:
            await own_entry(session, entry_id, caller)
            task_id = None if task_key is None else (await task_by_key(session, task_key)).id
            changes = TimeEntryUpdate(
                task_id=task_id,
                work_date=work_date,
                duration_minutes=minutes,
                note=note,
                billable=billable,
                start_time=start_time,
            )
            entry = await time_entries.update_entry(session, entry_id, changes, caller)
            return entry_info(entry)

        return await run(ctx, action)

    @mcp.tool(annotations=ToolAnnotations(destructive_hint=True, open_world_hint=False))
    async def delete_time_entry(entry_id: uuid.UUID, ctx: Context) -> TimeEntryInfo:
        """Deletes one of your own time entries, by id from list_time_entries (others',
        also for admins, only in the app). Not in invoiced months."""

        async def action(session: AsyncSession, caller: User) -> TimeEntryInfo:
            await own_entry(session, entry_id, caller)
            entry = await time_entries.update_entry(
                session, entry_id, TimeEntryUpdate(archived=True), caller
            )
            return entry_info(entry)

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def update_task(
        task_key: str,
        ctx: Context,
        title: Annotated[
            str | None, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
        ] = None,
        description: Annotated[str | None, Field(max_length=20_000)] = None,
        start_date: date | None = None,
        due_date: date | None = None,
        estimate: str | None = None,
        assignees: list[str] | None = None,
        clear: list[Literal["start_date", "due_date", "estimate"]] | None = None,
        move_to: str | None = None,
    ) -> TaskChange:
        """Changes a task: title, description (Markdown, replaces it), start or due date,
        estimate ("4h", "1:30", "90m"), assignees (teammates by name; replaces them, [] for
        nobody). `clear` empties dates or the estimate. Only what's given changes; the
        status has set_task_status.
        `move_to` moves it: a top-level task's key ("WEB-3") makes it that task's subtask,
        a project key ("APP") makes it a top-level task there (its own project's key, for a
        subtask). In another project it gets a new key there (returned; the old one is gone),
        with its subtasks; its "blocked by" links to tasks left behind go."""
        estimate_minutes = None if estimate is None else parse_estimate(estimate)

        async def action(session: AsyncSession, caller: User) -> TaskChange:
            task = await task_by_key(session, task_key)
            fields: dict[str, Any] = {}
            if title is not None:
                fields["title"] = title
            if description is not None:
                fields["description_md"] = description
            if start_date is not None:
                fields["start_date"] = start_date
            if due_date is not None:
                fields["due_date"] = due_date
            if estimate_minutes is not None:
                fields["estimate_minutes"] = estimate_minutes
            if assignees is not None:
                team = list(await session.scalars(select(User).where(User.active)))
                fields["assignee_ids"] = [_teammate(team, name).id for name in assignees]
            for name in clear or []:
                fields["estimate_minutes" if name == "estimate" else name] = None
            move = None if move_to is None else await destination(session, move_to)
            if not fields and move is None:
                raise ToolError("Nothing to change.")
            names = {
                "description_md": "description",
                "estimate_minutes": "estimate",
                "assignee_ids": "assignees",
            }
            changed = [names.get(f, f) for f in fields]
            key = task.key
            if fields:
                key = (await tasks.update_task(session, task.id, TaskUpdate(**fields), caller)).key
            if move is not None:
                key = (await tasks.move_task(session, task.id, move, caller)).key
                changed.append("moved")
            return TaskChange(task=key, changed=changed)

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def list_people(ctx: Context) -> list[str]:
        """The active teammates' names, e.g. for assignees or a person's time."""

        async def action(session: AsyncSession, _caller: User) -> list[str]:
            found = await session.scalars(select(User).where(User.active).order_by(User.name))
            return [user.name for user in found]

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def list_absences(
        date_from: date, date_to: date, ctx: Context, person: str | None = None
    ) -> list[AbsenceInfo]:
        """Who is away from `date_from` to `date_to` (both included, at most a year),
        everyone's or one person's (by name), earliest first: vacation, other, or "away"
        (sickness is never told apart). Days in `hours` are off only for those hours. The
        ids are for update_absence."""
        if date_from > date_to:
            raise ToolError("date_from is after date_to.")

        async def action(session: AsyncSession, _caller: User) -> list[AbsenceInfo]:
            capacity.check_range(date_from, date_to)
            user_ids = []
            if person:
                user_ids = [_teammate(list(await session.scalars(select(User))), person).id]
            found = await capacity.list_absences(
                session, date_from=date_from, date_to=date_to, user_ids=user_ids
            )
            return [absence_info(absence) for absence in found]

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def add_absence(
        start_date: date,
        end_date: date,
        ctx: Context,
        kind: Literal["vacation", "other"] = "vacation",
        start_time: time | None = None,
        end_time: time | None = None,
        note: Annotated[str, Field(max_length=500)] = "",
    ) -> AbsenceInfo:
        """Enters an absence from `start_date` to `end_date` (both included, off all day):
        vacation, or other (e.g. training, a doctor's appointment). Always yours: others'
        absences, also for admins, are entered in the app. For a single day,
        `start_time` and `end_time` (local, e.g. "08:00") make it only those hours.
        Refused when you're already away then. Sickness can't be entered here (only in
        the app). `note` should say nothing about health."""
        if (start_time is None) != (end_time is None):
            raise ToolError("Give both start_time and end_time, or neither.")
        if start_time is not None and start_date != end_date:
            raise ToolError("Hours only work for a single day (start_date = end_date).")

        async def action(session: AsyncSession, caller: User) -> AbsenceInfo:
            partial = (
                [PartialDay(date=start_date, start=start_time, end=end_time)]
                if start_time is not None and end_time is not None
                else []
            )
            absence = await capacity.create_absence(
                session,
                AbsenceCreate(
                    kind=AbsenceKind(kind),
                    start_date=start_date,
                    end_date=end_date,
                    partial_days=partial,
                    note=note,
                ),
                caller,
            )
            return absence_info(absence)

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def update_absence(
        absence_id: uuid.UUID,
        ctx: Context,
        start_date: date | None = None,
        end_date: date | None = None,
        kind: Literal["vacation", "other"] | None = None,
        start_time: time | None = None,
        end_time: time | None = None,
        all_day: bool = False,
        note: Annotated[str | None, Field(max_length=500)] = None,
    ) -> AbsenceInfo:
        """Changes one of your own absences (others', also for admins, only in the app),
        by id from list_absences: its
        days, kind (vacation or other) or note. On a single day, `start_time` and
        `end_time` make it only those hours, `all_day` the whole day again. Only what's
        given changes. Refused when the person would be away twice at the same time.
        "away" ones (sickness) can only be changed in the app, and nothing is deleted
        here."""
        if (start_time is None) != (end_time is None):
            raise ToolError("Give both start_time and end_time, or neither.")
        if all_day and start_time is not None:
            raise ToolError("Give either hours or all_day, not both.")

        async def action(session: AsyncSession, caller: User) -> AbsenceInfo:
            absence = await capacity.get_absence(session, absence_id)
            if absence.archived_at is not None:
                raise ToolError("No absence with that id.")
            if absence.user_id != caller.id:
                raise ToolError(ERROR_TEXT["capacity_forbidden"])
            if absence.kind == AbsenceKind.SICK:
                raise ToolError("That absence can only be changed in the app.")
            start = start_date or absence.start_date
            end = end_date or absence.end_date
            fields: dict[str, Any] = {}
            if start_date is not None:
                fields["start_date"] = start_date
            if end_date is not None:
                fields["end_date"] = end_date
            if kind is not None:
                fields["kind"] = AbsenceKind(kind)
            if note is not None:
                fields["note"] = note
            if start_time is not None and end_time is not None:
                if start != end:
                    raise ToolError("Hours only work for a single day (start = end date).")
                fields["partial_days"] = [PartialDay(date=start, start=start_time, end=end_time)]
            elif all_day:
                fields["partial_days"] = []
            elif absence.partial_days and (start_date or end_date):
                # Hours of days that leave the range would make it invalid: they go.
                fields["partial_days"] = [
                    PartialDay(
                        date=date.fromisoformat(part["date"]),
                        start=time.fromisoformat(part["start"]),
                        end=time.fromisoformat(part["end"]),
                    )
                    for part in absence.partial_days
                    if start <= date.fromisoformat(part["date"]) <= end
                ]
            if not fields:
                raise ToolError("Nothing to change.")
            updated = await capacity.update_absence(
                session, absence.id, AbsenceUpdate(**fields), caller
            )
            return absence_info(updated)

        return await run(ctx, action)

    @mcp.tool(annotations=READ)
    async def list_customers(ctx: Context) -> list[CustomerInfo]:
        """The active customers by name and hourly rate, each with its active projects (as
        in list_projects). No contact details."""

        async def action(session: AsyncSession, _caller: User) -> list[CustomerInfo]:
            found = await session.scalars(
                select(Customer)
                .where(Customer.archived_at.is_(None))
                .order_by(func.lower(Customer.name))
            )
            active = await _active_projects(session)
            return [
                CustomerInfo(
                    name=customer.name,
                    hourly_rate_eur=eur(customer.default_hourly_rate_cents),
                    projects=[
                        project_info(project)
                        for project in active
                        if project.customer_id == customer.id
                    ],
                )
                for customer in found
            ]

        return await run(ctx, action)

    @mcp.tool(annotations=WRITE)
    async def set_hourly_rate(
        rate_eur: Annotated[float | None, Field(ge=0, le=MAX_RATE_EUR)],
        ctx: Context,
        customer: str | None = None,
        project_key: str | None = None,
    ) -> RateChange:
        """Admins only: sets a customer's hourly rate (by name; for its projects without a
        rate of their own) or a project's own rate (by key), in EUR. `rate_eur` empty
        removes it (a project then takes its customer's). Only time logged from now on gets
        the new rate; time already logged keeps its rate (applying it to that is done in
        the app). Give exactly one of `customer` and `project_key`."""
        if (customer is None) == (project_key is None):
            raise ToolError("Give exactly one of customer and project_key.")
        cents = None if rate_eur is None else round(rate_eur * 100)

        async def action(session: AsyncSession, caller: User) -> RateChange:
            if caller.role != UserRole.ADMIN:
                raise ToolError("Only admins can change hourly rates.")
            if customer is not None:
                found = await _customer(session, customer)
                changed = await customers.update_customer(
                    session,
                    get_storage(),  # a rate brings no logo; the signature wants one
                    found.id,
                    CustomerUpdate(default_hourly_rate_cents=cents),
                    caller,
                )
                return RateChange(
                    customer=changed.name,
                    project_key=None,
                    hourly_rate_eur=eur(changed.default_hourly_rate_cents),
                    effective_hourly_rate_eur=None,
                )
            project = await projects.get_project_by_key(session, cast(str, project_key))
            if project.archived_at is not None or project.is_template:
                raise ToolError("No project with that key.")
            updated = await projects.update_project(
                session, project.id, ProjectUpdate(hourly_rate_cents=cents)
            )
            return RateChange(
                customer=updated.customer.name if updated.customer else None,
                project_key=updated.key,
                hourly_rate_eur=eur(updated.hourly_rate_cents),
                effective_hourly_rate_eur=eur(updated.effective_hourly_rate_cents),
            )

        return await run(ctx, action)

    return mcp


async def _jour_fixe_tasks(session: AsyncSession) -> dict[str, Task]:
    """Per project key, the task its jour fixe share goes on, as the app's dialog picks it:
    an open retainer's (its "Jour fixe" subtask, or the retainer switched on itself) before
    the project's own, the newest first."""
    found = await tasks.list_tasks(session, jour_fixe=True, statuses=OPEN_STATUSES)

    def rank(task: Task) -> tuple[int, int]:
        if task.parent_id is not None:
            return (2, task.number)
        return (1 if task.title.strip().lower() != "jour fixe" else 0, task.number)

    current: dict[str, Task] = {}
    for task in found:
        if task.project.archived_at is not None:
            continue
        best = current.get(task.project.key)
        if best is None or rank(task) > rank(best):
            current[task.project.key] = task
    return current


async def _active_projects(session: AsyncSession) -> list[Project]:
    """The active projects that aren't templates, by name, with their customer."""
    found = await session.scalars(
        select(Project)
        .options(joinedload(Project.customer))
        .where(Project.archived_at.is_(None), ~Project.is_template)
        .order_by(Project.name)
    )
    return list(found)


def _listable() -> Select[Task]:
    """Tasks Claude may see: not archived, in an active project that isn't a template."""
    return (
        select(Task)
        .join(Task.project)
        .options(joinedload(Task.project))
        .where(Task.archived_at.is_(None), Project.archived_at.is_(None), ~Project.is_template)
    )


def _escape(word: str) -> str:
    return word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _customer(session: AsyncSession, name: str) -> Customer:
    """The one customer called `name` (or whose name contains it, if that's unique)."""
    wanted = name.strip().casefold()
    found = list(await session.scalars(select(Customer).where(func.lower(Customer.name) == wanted)))
    if not found:
        found = list(
            await session.scalars(
                select(Customer).where(Customer.name.ilike(f"%{_escape(wanted)}%", escape="\\"))
            )
        )
    if len(found) != 1:
        raise ToolError(f'No unique customer named "{name}"; use the full name.')
    return found[0]


def _teammate(team: list[User], name: str) -> User:
    """The one person in `team` called `name` (full name, or first name if unique)."""
    wanted = name.strip().casefold()
    full = [user for user in team if user.name.casefold() == wanted]
    first = [user for user in team if user.name.casefold().split(" ")[0] == wanted]
    found = full or first
    if len(found) != 1:
        raise ToolError(f'No unique teammate named "{name}"; use the full name.')
    return found[0]
