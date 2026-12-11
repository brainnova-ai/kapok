"""When emails go out (the backlog's "Notifications: email"):

- A mention, MENTION_DELAY after it was made, unless it's been read in the app by then
  (whoever is at their desk saw it already). Mentions older than MENTION_MAX_AGE never go
  out, so switching email on doesn't send old ones.
- The morning digest, on workdays (Monday to Friday, not on public holidays) from the
  person's `digest_at` (7:30 unless they picked another time), once a day, not while
  they're away all day: hours still missing on the last workday (after that week's
  overtime so far), the tasks due today or
  overdue, and the unread notifications since the last digest; apart from that, who of
  the team (you too, for some hours) is on vacation today. Nothing to tell, no email.

Both follow the person's settings (`email_mentions`, `email_digest`, and the kinds they
switched off for the bell). The loop in main.py calls `send_due_emails` every minute.
What's sent is marked first and committed (`notifications.emailed_at`,
`users.digest_sent_at`), so restarts and a second process never send anything twice; a
failed send is logged and not tried again."""

import asyncio
import logging
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.capacity import service as capacity
from kapok.capacity.models import Absence, AbsenceKind
from kapok.capacity.service import holidays_between
from kapok.comments.models import Comment
from kapok.config import get_settings
from kapok.db.session import get_sessionmaker
from kapok.mail import content
from kapok.mail.sender import get_mailer
from kapok.notifications import lazy
from kapok.notifications import service as notifications
from kapok.notifications.kinds import NotificationKind
from kapok.notifications.models import Notification
from kapok.projects.models import Project
from kapok.tasks.models import OPEN_STATUSES, Task, task_assignees
from kapok.users.models import User

MENTION_DELAY = timedelta(minutes=2)
MENTION_MAX_AGE = timedelta(hours=24)
# A digest lists this many news at most, the rest as "… and 3 more" (counted up to
# DIGEST_NEWS_COUNTED).
DIGEST_NEWS = 25
DIGEST_NEWS_COUNTED = 500
# And this many due tasks, the most overdue first.
DIGEST_DUE = 25
# The last workday is looked for this many days back (a long weekend and some).
LAST_WORKDAY_DAYS = 7
CHECK_SECONDS = 60

log = logging.getLogger(__name__)


async def send_due_emails(session: AsyncSession, now: datetime) -> None:
    await send_mentions(session, now)
    await send_digests(session, now)


# --- mentions ---------------------------------------------------------------------------


async def send_mentions(session: AsyncSession, now: datetime) -> int:
    """Emails the mentions that are due; how many went out."""
    pending = await session.scalars(
        select(Notification)
        .join(User, User.id == Notification.user_id)
        .join(Comment, Comment.id == Notification.comment_id)
        .join(Project, Project.id == Notification.project_id)
        .outerjoin(Task, Task.id == Notification.task_id)
        .where(
            Notification.kind == NotificationKind.MENTION,
            Notification.emailed_at.is_(None),
            Notification.read_at.is_(None),
            Notification.created_at <= now - MENTION_DELAY,
            Notification.created_at > now - MENTION_MAX_AGE,
            User.active,
            User.email_mentions,
            ~User.notifications_off.contains([NotificationKind.MENTION]),
            Comment.archived_at.is_(None),
            Project.archived_at.is_(None),
            Task.archived_at.is_(None),
        )
        .options(
            joinedload(Notification.actor),
            joinedload(Notification.project),
            joinedload(Notification.task).joinedload(Task.project),
            joinedload(Notification.comment),
        )
        .order_by(Notification.created_at)
    )
    sent = 0
    for notification in pending.unique().all():
        claimed = await session.scalar(
            update(Notification)
            .where(Notification.id == notification.id, Notification.emailed_at.is_(None))
            .values(emailed_at=now)
            .returning(Notification.id)
        )
        await session.commit()
        if claimed is None:
            continue  # another process took it
        user = await session.get_one(User, notification.user_id)
        try:
            await get_mailer().send(content.mention_email(user, notification))
            sent += 1
        except Exception:
            log.exception("Couldn't email mention %s", notification.id)
    return sent


# --- the morning digest -------------------------------------------------------------------


def local_workday(now: datetime) -> datetime | None:
    """`now` in the team's time zone, if it's a workday (digests come only then)."""
    local = now.astimezone(ZoneInfo(get_settings().time_zone))
    today = local.date()
    if today.weekday() >= 5 or holidays_between(today, today):
        return None
    return local


async def _away_all_day(session: AsyncSession, user: User, today: date) -> bool:
    absences = await session.scalars(
        select(Absence).where(
            Absence.user_id == user.id,
            Absence.archived_at.is_(None),
            Absence.start_date <= today,
            Absence.end_date >= today,
        )
    )
    partial = today.isoformat()
    return any(
        all(day.get("date") != partial for day in absence.partial_days) for absence in absences
    )


async def on_vacation(session: AsyncSession, today: date) -> list[content.OnVacation]:
    """Who's on vacation today (the recipient too, off for some hours), by name, with the
    minutes when only part of the day. Only vacation: other absences (and sickness above
    all) stay in the app."""
    absences = await session.execute(
        select(Absence, User.name)
        .join(User, User.id == Absence.user_id)
        .where(
            Absence.kind == AbsenceKind.VACATION,
            Absence.archived_at.is_(None),
            Absence.start_date <= today,
            Absence.end_date >= today,
            User.active,
        )
        .order_by(User.name)
    )
    day = today.isoformat()
    people: list[content.OnVacation] = []
    for absence, name in absences.all():
        part = next((part for part in absence.partial_days if part.get("date") == day), None)
        people.append(content.OnVacation(name, int(part["minutes"]) if part else None))
    return people


async def _due_tasks(session: AsyncSession, user: User, today: date) -> list[Task]:
    """The person's open tasks due today or overdue (as far as they want reminders of
    them), the most overdue first; never in templates or archived projects."""
    windows: list[ColumnElement[bool]] = []
    if NotificationKind.DUE_SOON not in user.notifications_off:
        windows.append(Task.due_date == today)
    if NotificationKind.OVERDUE not in user.notifications_off:
        windows.append(Task.due_date < today)
    if not windows:
        return []
    assigned = select(task_assignees.c.task_id).where(task_assignees.c.user_id == user.id)
    tasks = await session.scalars(
        select(Task)
        .join(Task.project)
        .where(
            Task.id.in_(assigned),
            Task.status.in_(OPEN_STATUSES),
            Task.archived_at.is_(None),
            Project.archived_at.is_(None),
            ~Project.is_template,
            or_(*windows),
        )
        .options(joinedload(Task.project))
        .order_by(Task.due_date, Task.number)
        .limit(DIGEST_DUE)
    )
    return list(tasks)


async def missing_hours(
    session: AsyncSession, user: User, today: date
) -> content.MissingHours | None:
    """The person's last workday before `today` (a day with time to work after holidays
    and absences, from their weekly hours) if less than that is logged on it and the
    overtime of that week so far (Monday up to the day before) doesn't make up for it;
    else None, also without weekly hours. A shortfall the overtime covers only in part
    comes with what's left."""
    days = await capacity.get_capacity(
        session,
        user.id,
        # Far enough back for the last workday's whole week.
        today - timedelta(days=LAST_WORKDAY_DAYS + 6),
        today - timedelta(days=1),
        today,
    )
    recent = [day for day in days.days if day.date >= today - timedelta(days=LAST_WORKDAY_DAYS)]
    last = next((day for day in reversed(recent) if day.capacity_minutes > 0), None)
    if last is None or last.logged_minutes >= last.capacity_minutes:
        return None
    monday = last.date - timedelta(days=last.date.weekday())
    overtime = sum(
        day.logged_minutes - day.capacity_minutes
        for day in days.days
        if monday <= day.date < last.date
    )
    short = last.capacity_minutes - last.logged_minutes
    if overtime >= short:
        return None
    return content.MissingHours(
        day=last.date,
        logged_minutes=last.logged_minutes,
        capacity_minutes=last.capacity_minutes,
        credit_minutes=max(overtime, 0),
    )


async def send_digests(session: AsyncSession, now: datetime) -> int:
    """Sends the digests whose time has come today and that weren't sent today yet (so a
    time changed after the digest doesn't bring a second one); how many went out."""
    local = local_workday(now)
    if local is None:
        return 0
    today = local.date()
    start_of_day = datetime.combine(today, time(), local.tzinfo)
    waiting = await session.scalars(
        select(User).where(
            User.active,
            User.email_digest,
            User.digest_at <= local.time().replace(tzinfo=None),
            or_(User.digest_sent_at.is_(None), User.digest_sent_at < start_of_day),
        )
    )
    sent = 0
    for user in waiting.all():
        if await _away_all_day(session, user, today):
            continue  # the next digest covers these days too
        previous = user.digest_sent_at
        claimed = await session.scalar(
            update(User)
            .where(User.id == user.id, User.digest_sent_at.is_not_distinct_from(previous))
            .values(digest_sent_at=now)
            .returning(User.id)
        )
        await session.commit()
        if claimed is None:
            continue
        try:
            if await _send_digest(session, user, today, since=previous or now - timedelta(days=1)):
                sent += 1
        except Exception:
            log.exception("Couldn't send the digest of %s", user.id)
    return sent


async def _send_digest(session: AsyncSession, user: User, today: date, since: datetime) -> bool:
    # The notifications that come from the state of things (budgets, the plan) are added
    # when someone reads theirs; the digest reads them, so it adds them first.
    await lazy.ensure_notifications(session, user, today)
    news = await notifications.unread_since(session, user, today, since, limit=DIGEST_NEWS_COUNTED)
    due = await _due_tasks(session, user, today)
    missing = await missing_hours(session, user, today)
    away = await on_vacation(session, today)
    if not news and not due and missing is None and not away:
        return False
    more = max(len(news) - DIGEST_NEWS, 0)
    message = content.digest_email(
        user,
        today,
        [content.due_line(task, today, user.locale) for task in due],
        [content.notification_line(item, user.locale) for item in news[:DIGEST_NEWS]],
        more,
        missing,
        away,
    )
    await get_mailer().send(message)
    return True


# --- the loop -----------------------------------------------------------------------------


async def run_emails() -> None:
    """Sends the due emails every CHECK_SECONDS until cancelled; a failed run is logged
    and tried again next time."""
    while True:
        try:
            async with get_sessionmaker()() as session:
                await send_due_emails(session, datetime.now(UTC))
        except Exception:
            log.exception("Sending emails failed")
        await asyncio.sleep(CHECK_SECONDS)
