"""Emails (mail/): mentions after a short delay, the morning digest, the "unblocked"
notification, the settings, and how the relay is spoken to."""

import re
import struct
import zlib
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager
from datetime import UTC, date, datetime, time, timedelta
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Self
from zoneinfo import ZoneInfo

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.capacity.models import Absence, AbsenceKind
from kapok.capacity.service import holidays_between
from kapok.config import get_settings
from kapok.mail import fauli, sender
from kapok.mail.content import (
    PNG_SIGNATURE,
    VACATION_FAULI_CID,
    MissingHours,
    de_date,
    missing_line,
    wordmark_size,
)
from kapok.mail.sender import MailError, SmtpMailer, use_mailer
from kapok.mail.service import missing_hours, send_digests, send_mentions
from kapok.users.models import User, UserLocale

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
type ActAs = Callable[[User], AbstractContextManager[None]]


class FakeMailer:
    def __init__(self) -> None:
        self.sent: list[EmailMessage] = []

    async def send(self, message: EmailMessage) -> None:
        self.sent.append(message)


@pytest.fixture
def mailer() -> Iterator[FakeMailer]:
    fake = FakeMailer()
    use_mailer(fake)
    yield fake
    use_mailer(None)


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    response = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    return response.json()


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna Berg")
    session.add(anna)
    await session.commit()
    return anna


async def new_task(client: httpx2.AsyncClient, project: Json, **fields: object) -> Json:
    response = await client.post(
        "/api/tasks", json={"project_id": project["id"], "title": "Build", **fields}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def mention_anna(client: httpx2.AsyncClient, task: Json, anna: User) -> Json:
    body = f'Look, [@ id="{anna.id}" label="{anna.name}"]'
    response = await client.post("/api/comments", json={"task_id": task["id"], "body_md": body})
    assert response.status_code == 201, response.text
    return response.json()


def text_of(message: EmailMessage) -> str:
    part = message.get_body(("plain",))
    assert part is not None
    return part.get_content()


def html_of(message: EmailMessage) -> str:
    part = message.get_body(("html",))
    assert part is not None
    return part.get_content()


# --- mentions ---------------------------------------------------------------------------


async def test_a_mention_goes_out_after_the_delay_once(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User, mailer: FakeMailer
) -> None:
    task = await new_task(client, project, title="Landing page")
    posted = await mention_anna(client, task, anna)

    assert await send_mentions(session, datetime.now(UTC)) == 0  # just made: wait
    later = datetime.now(UTC) + timedelta(minutes=3)
    assert await send_mentions(session, later) == 1
    assert await send_mentions(session, later) == 0  # once

    [message] = mailer.sent
    assert message["To"] == "Anna Berg <anna@example.com>"
    assert message["Subject"] == f"Tester hat dich in {task['key']} erwähnt"
    assert message["From"] == "kapok <kapok@localhost>"  # no MAIL_SENDER in tests
    assert "Look, @Anna Berg" in text_of(message)
    link = f"/tasks/{task['key']}#comment-{posted['id']}"
    assert link in text_of(message)
    assert link in html_of(message)


async def test_no_mention_email_when_read_switched_off_or_old(
    client: httpx2.AsyncClient,
    session: AsyncSession,
    project: Json,
    anna: User,
    mailer: FakeMailer,
    act_as: ActAs,
) -> None:
    task = await new_task(client, project)
    await mention_anna(client, task, anna)
    with act_as(anna):
        await client.post("/api/notifications/read")  # seen in the app
    assert await send_mentions(session, datetime.now(UTC) + timedelta(minutes=3)) == 0

    anna.email_mentions = False
    await session.commit()
    await mention_anna(client, task, anna)
    assert await send_mentions(session, datetime.now(UTC) + timedelta(minutes=3)) == 0

    anna.email_mentions = True
    await session.commit()
    assert await send_mentions(session, datetime.now(UTC) + timedelta(days=2)) == 0  # too old
    assert mailer.sent == []


async def test_a_mention_email_in_english(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User, mailer: FakeMailer
) -> None:
    anna.locale = UserLocale.EN
    await session.commit()
    task = await new_task(client, project)
    await mention_anna(client, task, anna)
    await send_mentions(session, datetime.now(UTC) + timedelta(minutes=3))
    assert mailer.sent[0]["Subject"] == f"Tester mentioned you in {task['key']}"


# --- the morning digest ------------------------------------------------------------------


def next_workday() -> date:
    day = datetime.now(UTC).date() + timedelta(days=1)
    while day.weekday() >= 5 or holidays_between(day, day):
        day += timedelta(days=1)
    return day


def at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime.combine(day, time(hour, minute), ZoneInfo(get_settings().time_zone))


async def test_the_digest_lists_due_tasks_and_news_once_a_day(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User, mailer: FakeMailer
) -> None:
    day = next_workday()
    anna.digest_sent_at = datetime.now(UTC) - timedelta(hours=1)
    await session.commit()
    due = await new_task(
        client, project, title="Send invoice", due_date=day.isoformat(), assignee_ids=[str(anna.id)]
    )
    assigned = await new_task(client, project, title="Fix menu", assignee_ids=[str(anna.id)])

    assert await send_digests(session, at(day, 7, 0)) == 0  # not yet
    assert await send_digests(session, at(day, 8, 0)) == 1
    assert await send_digests(session, at(day, 9, 0)) == 0  # once a day

    [message] = mailer.sent
    assert message["To"] == "Anna Berg <anna@example.com>"
    assert message["Subject"] == f"Dein Tag in kapok, {de_date(day)}"
    text = text_of(message)
    assert "Guten Morgen, Anna" in text
    assert f"{due['key']} ist heute fällig\nSend invoice" in text
    assert f"Tester hat dir {assigned['key']} zugewiesen\nFix menu" in text
    # The reminder of the due task isn't news on top.
    assert text.count("ist heute fällig") == 1
    assert f"/tasks/{assigned['key']}" in html_of(message)


async def test_no_digest_without_news_away_or_switched_off(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User, mailer: FakeMailer
) -> None:
    day = next_workday()
    await new_task(client, project, due_date=day.isoformat(), assignee_ids=[str(anna.id)])
    # Not vacation, which would bring the others a digest about it.
    session.add(Absence(user_id=anna.id, kind=AbsenceKind.OTHER, start_date=day, end_date=day))
    anna.digest_sent_at = before = datetime.now(UTC) - timedelta(hours=1)
    await session.commit()

    assert await send_digests(session, at(day, 8)) == 0  # away: the next one covers it
    assert anna.digest_sent_at == before

    anna.email_digest = False
    await session.commit()
    assert await send_digests(session, at(day + timedelta(days=1), 8)) == 0
    assert mailer.sent == []

    saturday = day + timedelta(days=(5 - day.weekday()) % 7)
    assert await send_digests(session, at(saturday, 8)) == 0


async def test_the_digest_comes_at_your_own_time_once_a_day(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User, mailer: FakeMailer
) -> None:
    day = next_workday()
    await new_task(client, project, due_date=day.isoformat(), assignee_ids=[str(anna.id)])
    anna.digest_at = time(9, 30)
    anna.digest_sent_at = datetime.now(UTC) - timedelta(hours=1)
    await session.commit()

    assert await send_digests(session, at(day, 9, 0)) == 0  # 7:30 is past, hers isn't
    assert await send_digests(session, at(day, 9, 30)) == 1

    # A later time picked after today's digest doesn't bring a second one today.
    anna.digest_at = time(11, 0)
    await session.commit()
    assert await send_digests(session, at(day, 11, 0)) == 0
    assert len(mailer.sent) == 1


# --- unblocked -----------------------------------------------------------------------------


async def test_the_last_finished_blocker_tells_the_assignees(
    client: httpx2.AsyncClient, project: Json, anna: User, act_as: ActAs
) -> None:
    design = await new_task(client, project, title="Design")
    server = await new_task(client, project, title="Server")
    launch = await new_task(client, project, title="Launch", assignee_ids=[str(anna.id)])
    blockers = [design["id"], server["id"]]
    await client.patch(f"/api/tasks/{launch['id']}", json={"add_blocker_ids": blockers})

    async def unblocked() -> list[Json]:
        with act_as(anna):
            items = (await client.get("/api/notifications")).json()
        return [item for item in items if item["kind"] == "unblocked"]

    await client.patch(f"/api/tasks/{design['id']}", json={"status": "done"})
    assert await unblocked() == []  # the server still blocks it
    await client.patch(f"/api/tasks/{server['id']}", json={"status": "closed"})
    [item] = await unblocked()
    assert item["task"]["key"] == launch["key"]


# --- settings ------------------------------------------------------------------------------


async def test_email_settings_are_yours(client: httpx2.AsyncClient) -> None:
    me = (await client.get("/api/users/me")).json()
    assert (me["email_mentions"], me["email_digest"]) == (True, True)
    response = await client.patch("/api/users/me", json={"email_digest": False})
    assert response.json()["email_digest"] is False
    assert response.json()["email_mentions"] is True
    assert me["digest_at"] == "07:30:00"
    response = await client.patch("/api/users/me", json={"digest_at": "09:30:45"})
    assert response.json()["digest_at"] == "09:30:00"  # to the minute


# --- the relay -----------------------------------------------------------------------------


async def test_the_relay_gets_tls_first_and_the_app_s_host_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []

    class FakeSmtp:
        def __init__(self, host: str, port: int, *, local_hostname: str, timeout: int) -> None:
            calls.append(f"connect {host}:{port} as {local_hostname}")

        def __enter__(self) -> Self:
            return self

        def __exit__(self, *_exc: object) -> None:
            calls.append("quit")

        def starttls(self, *, context: object) -> None:
            calls.append("starttls")

        def send_message(self, message: EmailMessage) -> None:
            calls.append(f"send {message['Subject']}")

    monkeypatch.setattr(sender.smtplib, "SMTP", FakeSmtp)
    message = EmailMessage()
    message["Subject"] = "Hi"
    message.set_content("Hello")
    await SmtpMailer("smtp-relay.gmail.com", 587, "kapok.example.com").send(message)
    assert calls == [
        "connect smtp-relay.gmail.com:587 as kapok.example.com",
        "starttls",
        "send Hi",
        "quit",
    ]


async def test_a_refused_email_is_a_mail_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_args: object, **_kwargs: object) -> None:
        raise ConnectionRefusedError

    monkeypatch.setattr(sender.smtplib, "SMTP", refuse)
    with pytest.raises(MailError):
        await SmtpMailer("smtp-relay.gmail.com", 587, "kapok.example.com").send(EmailMessage())


# --- hours still to log ----------------------------------------------------------------------

EIGHT_HOURS = [480] * 5 + [0, 0]


def png(width: int, height: int) -> bytes:
    """A PNG's start: the signature and the IHDR chunk, which carries the size."""
    ihdr = b"IHDR" + struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    crc = struct.pack(">I", zlib.crc32(ihdr))
    return bytes.fromhex("89504e470d0a1a0a") + struct.pack(">I", 13) + ihdr + crc


async def test_the_lockup_has_the_wordmark_only_when_the_brand_ships_one(
    client: httpx2.AsyncClient,
    mailer: FakeMailer,
    anna: User,
    project: Json,
    session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setenv("STATIC_DIR", str(tmp_path))
    get_settings.cache_clear()
    assert wordmark_size() is None  # kapok's own brand: no email wordmark
    (tmp_path / "email").mkdir()
    (tmp_path / "email" / "wordmark.png").write_bytes(png(283, 48))
    # Scaled to the band's height of 20 px.
    assert wordmark_size() == (118, 20)

    task = await new_task(client, project, title="Landing page")
    await mention_anna(client, task, anna)
    await send_mentions(session, datetime.now(UTC) + timedelta(minutes=3))

    [message] = mailer.sent
    assert '/email/wordmark.png" width="118" height="20"' in html_of(message)
    get_settings.cache_clear()


def workday_before(day: date) -> date:
    before = day - timedelta(days=1)
    while before.weekday() >= 5 or holidays_between(before, before):
        before -= timedelta(days=1)
    return before


async def log_minutes(client: httpx2.AsyncClient, project: Json, day: date, minutes: int) -> None:
    task = await new_task(client, project, title=f"Arbeit {day} {minutes}")
    response = await client.post(
        "/api/time-entries",
        json={"task_id": task["id"], "work_date": day.isoformat(), "duration_minutes": minutes},
    )
    assert response.status_code == 201, response.text


async def test_hours_missing_on_the_last_workday(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User
) -> None:
    day = next_workday()
    last = workday_before(day)
    start = (last - timedelta(days=28)).isoformat()
    await client.post(
        "/api/work-schedules", json={"valid_from": start, "weekday_minutes": EIGHT_HOURS}
    )
    await log_minutes(client, project, last, 360)
    missing = await missing_hours(session, user, day)
    assert missing == MissingHours(day=last, logged_minutes=360, capacity_minutes=480)

    await log_minutes(client, project, last, 180)  # all of it, and an hour more
    assert await missing_hours(session, user, day) is None

    # Away that day: the workday before it counts (here, nothing logged on it).
    session.add(Absence(user_id=user.id, kind=AbsenceKind.VACATION, start_date=last, end_date=last))
    await session.commit()
    earlier = await missing_hours(session, user, day)
    assert earlier is not None
    assert (earlier.day, earlier.logged_minutes) == (workday_before(last), 0)


async def test_the_digest_says_which_hours_are_missing(
    client: httpx2.AsyncClient,
    session: AsyncSession,
    project: Json,
    user: User,
    anna: User,
    mailer: FakeMailer,
) -> None:
    day = next_workday()
    last = workday_before(day)
    await client.post(
        "/api/work-schedules",
        json={
            "valid_from": (last - timedelta(days=28)).isoformat(),
            "weekday_minutes": EIGHT_HOURS,
        },
    )
    await log_minutes(client, project, last, 360)
    user.digest_sent_at = anna.digest_sent_at = datetime.now(UTC) - timedelta(hours=1)
    await session.commit()

    # Nothing else to tell: the missing hours alone bring the email; Anna, without weekly
    # hours, gets none.
    assert await send_digests(session, at(day, 8)) == 1
    [message] = mailer.sent
    assert message["To"] == "Tester <tester@example.com>"
    text = text_of(message)
    weekday = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"][last.weekday()]
    assert f"{weekday}, {de_date(last)}: 6:00 h von 8:00 h erfasst" in text
    assert "Es fehlen noch 2:00 h." in text
    monday = last - timedelta(days=last.weekday())
    assert f"/timesheet?week={monday.isoformat()}" in html_of(message)
    assert "2:00 h fehlen" in html_of(message)


async def test_the_digest_says_who_is_on_vacation_apart(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User, mailer: FakeMailer
) -> None:
    day = next_workday()
    lea = User(email="lea@example.com", name="Lea Probst")
    jonas = User(email="jonas@example.com", name="Jonas Beispiel")
    ben = User(email="ben@example.com", name="Ben Krank")
    session.add_all([lea, jonas, ben])
    await session.flush()
    half = {"date": day.isoformat(), "start": "08:00", "end": "12:30", "minutes": 270}
    session.add_all(
        [
            Absence(user_id=lea.id, kind=AbsenceKind.VACATION, start_date=day, end_date=day),
            Absence(
                user_id=jonas.id,
                kind=AbsenceKind.VACATION,
                start_date=day,
                end_date=day + timedelta(days=1),
                partial_days=[half],
            ),
            # Sickness stays in the app.
            Absence(user_id=ben.id, kind=AbsenceKind.SICK, start_date=day, end_date=day),
            # Anna herself, off for some hours, is listed too.
            Absence(
                user_id=anna.id,
                kind=AbsenceKind.VACATION,
                start_date=day,
                end_date=day,
                partial_days=[half],
            ),
        ]
    )
    anna.digest_sent_at = datetime.now(UTC) - timedelta(hours=1)
    await session.commit()
    await new_task(client, project, due_date=day.isoformat(), assignee_ids=[str(anna.id)])

    assert await send_digests(session, at(day, 8)) >= 1  # the others get theirs too
    [message] = [sent for sent in mailer.sent if sent["To"].startswith("Anna")]
    text = text_of(message)
    assert (
        "WER IST HEUTE IM URLAUB?\n- Anna Berg (4,5h)\n- Jonas Beispiel (4,5h)\n- Lea Probst"
        in text
    )
    assert "Ben Krank" not in text
    assert "Nichts fällig" not in text
    html = html_of(message)
    # Below the button, in its own box.
    assert html.index("kapok öffnen</a>") < html.index("Wer ist heute im Urlaub?")
    assert "Jonas Beispiel (4,5h)</span>" in html
    # Fauli on vacation comes along inline, as a PNG.
    assert html.count(f'src="cid:{VACATION_FAULI_CID}"') == 3
    [image] = [part for part in message.walk() if part.get_content_type() == "image/png"]
    assert image["Content-ID"] == f"<{VACATION_FAULI_CID}>"
    assert image.get_content() == fauli.png(fauli.VACATION_FACE, scale=4)


def test_fauli_in_emails_is_the_app_s() -> None:
    """The vacation face matches the frontend's pixel map, and its PNG is 40 by 40."""
    poses = Path(__file__).parents[2] / "frontend/src/features/mascot/poses.ts"
    block = poses.read_text(encoding="utf-8").split("facevac: [", 1)[1].split("]", 1)[0]
    assert tuple(re.findall(r'"([^"]+)"', block)) == fauli.VACATION_FACE
    data = fauli.png(fauli.VACATION_FACE, scale=4)
    assert data.startswith(PNG_SIGNATURE)
    assert struct.unpack(">II", data[16:24]) == (40, 40)


async def test_vacations_alone_bring_the_digest(
    session: AsyncSession, anna: User, user: User, mailer: FakeMailer
) -> None:
    day = next_workday()
    session.add(Absence(user_id=user.id, kind=AbsenceKind.VACATION, start_date=day, end_date=day))
    anna.digest_sent_at = datetime.now(UTC) - timedelta(hours=1)
    await session.commit()

    # Anna gets one, saying there's nothing else; Tester, away all day, none.
    assert await send_digests(session, at(day, 8)) == 1
    [message] = mailer.sent
    assert message["To"] == "Anna Berg <anna@example.com>"
    text = text_of(message)
    assert "Nichts fällig, nichts Neues." in text
    assert "WER IST HEUTE IM URLAUB?\n- Tester" in text


async def test_the_week_s_overtime_makes_up_for_missing_hours(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User
) -> None:
    # A Thursday whose Monday to Wednesday are workdays.
    thursday = next_workday()
    while thursday.weekday() != 3 or holidays_between(
        thursday - timedelta(days=3), thursday - timedelta(days=1)
    ):
        thursday += timedelta(days=1)
    monday, tuesday, wednesday = (thursday - timedelta(days=n) for n in (3, 2, 1))
    await client.post(
        "/api/work-schedules",
        json={
            "valid_from": (monday - timedelta(days=28)).isoformat(),
            "weekday_minutes": EIGHT_HOURS,
        },
    )
    # The week before doesn't count: only Monday on.
    await log_minutes(client, project, monday - timedelta(days=3), 600)
    await log_minutes(client, project, monday, 500)  # +0:20
    await log_minutes(client, project, tuesday, 490)  # +0:10
    await log_minutes(client, project, wednesday, 450)  # -0:30: covered
    assert await missing_hours(session, user, thursday) is None

    # Ten minutes more missing on Wednesday than the week's overtime makes up for.
    entries = await client.get(
        "/api/time-entries",
        params={"date_from": wednesday.isoformat(), "date_to": wednesday.isoformat()},
    )
    [entry] = entries.json()
    response = await client.patch(
        f"/api/time-entries/{entry['id']}", json={"duration_minutes": 440}
    )
    assert response.status_code == 200, response.text
    missing = await missing_hours(session, user, thursday)
    assert missing == MissingHours(
        day=wednesday, logged_minutes=440, capacity_minutes=480, credit_minutes=30
    )
    assert missing is not None
    assert missing.short_minutes == 10
    line = missing_line(missing, UserLocale.DE)
    assert line.context.startswith(
        "Mit 0:30 h Überstunden aus der Woche verrechnet fehlen noch 0:10 h."
    )
    assert line.badge is not None
    assert line.badge[0] == "0:10 h fehlen"
