"""What the emails say, in the recipient's language: the one exception to "no UI text in
the backend", since an email has no frontend to translate it. The wording follows the
bell's (frontend `features/notifications/text.ts`); dates are de-DE either way.

The HTML follows the app: the lockup ("kapok", after the organization's wordmark when
its brand has one) on a System Teal band, a white
card on Cloud Mint, due dates as orange or red badges, one Pulse Orange button. Tables
and inline styles only (email clients ignore stylesheets and most layout CSS), always
light (`color-scheme`), and a plain-text part next to it."""

import struct
from dataclasses import dataclass
from datetime import date, timedelta
from email.message import EmailMessage
from email.utils import formataddr
from html import escape
from urllib.parse import urlencode

from kapok.config import get_settings
from kapok.mail import fauli
from kapok.notifications.kinds import NotificationKind
from kapok.notifications.models import Notification
from kapok.notifications.service import excerpt
from kapok.tasks.models import Task, TaskStatus
from kapok.users.models import User, UserLocale

# The palette as hex (frontend/src/brand/tokens/colors.css, the color-mix tints
# worked out): email clients don't know variables or color-mix.
NAVY = "#002432"  # Cipher Navy: headings
TEAL = "#033744"  # System Teal: body text, the header band
CLOUD_MINT = "#f4fcfc"  # the page around the card, text on the band
WHITE = "#ffffff"
MUTED = "#506e78"  # teal 70 %
ON_DARK_MUTED = "#aec0c6"  # the lockup's separator on the band
HAIRLINE = "#e4e9eb"  # teal 10 %
SUNKEN = "#f2f4f5"  # teal 5 %: key chips, the quoted message
ORANGE = "#f78837"  # Pulse Orange: the button
WARNING = ("#be6728", "#ffe8da")  # due today: orange dark on orange 20 %
DANGER = ("#cb4838", "#fbe4e0")  # overdue: signal red on red 15 %
FONT = "Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
# The organization's wordmark as a PNG (mail clients don't show SVG): only a brand folder
# that has one ships it (frontend/brands/<name>/public/email/), served with the frontend.
WORDMARK = "/email/wordmark.png"
WORDMARK_HEIGHT = 20
PNG_SIGNATURE = bytes.fromhex("89504e470d0a1a0a")

TEXTS: dict[UserLocale, dict[str, str]] = {
    UserLocale.DE: {
        "due_today_badge": "Heute fällig",
        "due_yesterday_badge": "Gestern fällig",
        "overdue_badge": "Überfällig seit {date}",
        "digest_preview": "{due} fällig · {news} neu",
        "missing_title": "Stunden nachtragen",
        "missing_line": "{weekday}, {date}: {logged} von {capacity} erfasst",
        "missing_context": "Es fehlen noch {missing}. Trag sie im Stundenzettel nach.",
        "missing_context_credit": "Mit {credit} Überstunden aus der Woche verrechnet fehlen "
        "noch {missing}. Trag sie im Stundenzettel nach.",
        "missing_badge": "{missing} fehlen",
        "missing_preview": "{missing} nachzutragen",
        "mention": "{name} hat dich in {key} erwähnt",
        "mention_chat": "{name} hat dich im Chat von {project} erwähnt",
        "assigned": "{name} hat dir {key} zugewiesen",
        "status": "{name} hat {key} auf {status} gesetzt",
        "comment": "{name} hat {key} kommentiert",
        "comment_chat": "{name} hat im Chat von {project} geschrieben",
        "reaction": "{name} hat auf deine Nachricht in {key} reagiert",
        "reaction_chat": "{name} hat auf deine Nachricht im Chat von {project} reagiert",
        "budget_near": "Budget von {project} zu {percent} % verbraucht",
        "budget_used_up": "Budget von {project} aufgebraucht",
        "plan_conflicts": "Konflikte im Plan für KW {week}",
        "unblocked": "{key} ist nicht mehr blockiert",
        "due_today": "{key} ist heute fällig",
        "overdue_yesterday": "{key} war gestern fällig",
        "overdue_since": "{key} ist seit {date} überfällig",
        "project_chat": "Projekt-Chat",
        "open": "In kapok öffnen",
        "open_app": "kapok öffnen",
        "greeting": "Guten Morgen, {name}",
        "digest_subject": "Dein Tag in kapok, {date}",
        "digest_intro": "Das steht heute an und ist seit der letzten Zusammenfassung neu.",
        "due": "Fällig",
        "news": "Neu für dich",
        "more": "… und {count} weitere in kapok",
        "on_vacation": "Wer ist heute im Urlaub?",
        "nothing_due": "Nichts fällig, nichts Neues.",
        "footer": "Welche E-Mails du bekommst, stellst du in kapok unter "
        "Benachrichtigungen im Benutzermenü ein.",
    },
    UserLocale.EN: {
        "due_today_badge": "Due today",
        "due_yesterday_badge": "Due yesterday",
        "overdue_badge": "Overdue since {date}",
        "digest_preview": "{due} due · {news} new",
        "missing_title": "Hours to log",
        "missing_line": "{weekday}, {date}: {logged} of {capacity} logged",
        "missing_context": "{missing} still missing. Add them in the timesheet.",
        "missing_context_credit": "With {credit} of overtime from the week, {missing} still "
        "missing. Add them in the timesheet.",
        "missing_badge": "{missing} missing",
        "missing_preview": "{missing} to log",
        "mention": "{name} mentioned you in {key}",
        "mention_chat": "{name} mentioned you in the {project} chat",
        "assigned": "{name} assigned {key} to you",
        "status": "{name} set {key} to {status}",
        "comment": "{name} commented on {key}",
        "comment_chat": "{name} wrote in the chat of {project}",
        "reaction": "{name} reacted to your message on {key}",
        "reaction_chat": "{name} reacted to your message in the {project} chat",
        "budget_near": "{percent} % of the {project} budget used",
        "budget_used_up": "{project} budget used up",
        "plan_conflicts": "Conflicts in the plan for week {week}",
        "unblocked": "{key} is no longer blocked",
        "due_today": "{key} is due today",
        "overdue_yesterday": "{key} was due yesterday",
        "overdue_since": "{key} has been overdue since {date}",
        "project_chat": "Project chat",
        "open": "Open in kapok",
        "open_app": "Open kapok",
        "greeting": "Good morning, {name}",
        "digest_subject": "Your day in kapok, {date}",
        "digest_intro": "What's due today, and what's new since the last summary.",
        "due": "Due",
        "news": "New for you",
        "more": "… and {count} more in kapok",
        "on_vacation": "Who's on vacation today?",
        "nothing_due": "Nothing due, nothing new.",
        "footer": "You choose which emails you get in kapok, under Notifications in the user menu.",
    },
}

STATUS_LABELS: dict[UserLocale, dict[TaskStatus, str]] = {
    UserLocale.DE: {
        TaskStatus.NOT_STARTED: "Nicht begonnen",
        TaskStatus.IN_PROGRESS: "In Arbeit",
        TaskStatus.PAUSED: "Pausiert",
        TaskStatus.DONE: "Erledigt",
        TaskStatus.CLOSED: "Geschlossen",
    },
    UserLocale.EN: {
        TaskStatus.NOT_STARTED: "Not started",
        TaskStatus.IN_PROGRESS: "In progress",
        TaskStatus.PAUSED: "Paused",
        TaskStatus.DONE: "Done",
        TaskStatus.CLOSED: "Closed",
    },
}


@dataclass(frozen=True)
class Line:
    """One thing in an email: what happened, below it the task or project, and where it
    leads in the app."""

    text: str
    context: str
    url: str
    # A due task in the HTML: its key as a chip, its title, and the due date as a badge
    # (text, tone); `text` is the plain-text part's line.
    key: str | None = None
    badge: tuple[str, tuple[str, str]] | None = None


WEEKDAYS: dict[UserLocale, list[str]] = {
    UserLocale.DE: [
        "Montag",
        "Dienstag",
        "Mittwoch",
        "Donnerstag",
        "Freitag",
        "Samstag",
        "Sonntag",
    ],
    UserLocale.EN: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
}


@dataclass(frozen=True)
class MissingHours:
    """The last workday on which less was logged than the weekly hours plan, more than
    the overtime earlier that week (`credit_minutes`, used up against it) makes up."""

    day: date
    logged_minutes: int
    capacity_minutes: int
    credit_minutes: int = 0

    @property
    def short_minutes(self) -> int:
        """What's still to log after the week's overtime."""
        return self.capacity_minutes - self.logged_minutes - self.credit_minutes


@dataclass(frozen=True)
class OnVacation:
    """A teammate on vacation today: all day, or for `minutes` of it."""

    name: str
    minutes: int | None = None


# Fauli on vacation, attached to the email and shown in it by this id; 20 px, drawn at
# twice that for sharp screens.
VACATION_FAULI_CID = "fauli-vacation@kapok"
VACATION_FAULI_SIZE = 20


def vacation_label(person: OnVacation) -> str:
    """ "Lea Probst", or "Jonas Beispiel (4h)" / "(2,5h)" when only part of the day
    (de-DE numbers in either language, like the app)."""
    if person.minutes is None:
        return person.name
    amount = f"{person.minutes / 60:.2f}".rstrip("0").rstrip(".").replace(".", ",")
    return f"{person.name} ({amount}h)"


def hours(minutes: int) -> str:
    """Like the app (frontend `formatDuration`): "6:00 h"."""
    return f"{minutes // 60}:{minutes % 60:02d} h"


def missing_line(missing: MissingHours, locale: UserLocale) -> Line:
    texts = TEXTS[locale]
    short = hours(missing.short_minutes)
    context = (
        texts["missing_context_credit"].format(missing=short, credit=hours(missing.credit_minutes))
        if missing.credit_minutes
        else texts["missing_context"].format(missing=short)
    )
    monday = missing.day - timedelta(days=missing.day.weekday())
    return Line(
        texts["missing_line"].format(
            weekday=WEEKDAYS[locale][missing.day.weekday()],
            date=de_date(missing.day),
            logged=hours(missing.logged_minutes),
            capacity=hours(missing.capacity_minutes),
        ),
        context,
        app_url("/timesheet", {"week": monday.isoformat()}),
        badge=(texts["missing_badge"].format(missing=short), WARNING),
    )


def de_date(day: date) -> str:
    return day.strftime("%d.%m.%Y")


def app_url(path: str, query: dict[str, str] | None = None, anchor: str | None = None) -> str:
    url = get_settings().public_url.rstrip("/") + path
    if query:
        url += "?" + urlencode(query)
    if anchor:
        url += "#" + anchor
    return url


def notification_url(notification: Notification) -> str:
    """Where the bell leads too: the task (at the comment), the project chat, the project
    (its budget) or the plan at its week with the conflicts open."""
    comment_anchor = f"comment-{notification.comment_id}" if notification.comment_id else None
    if notification.task is not None:
        return app_url(f"/tasks/{notification.task.key}", anchor=comment_anchor)
    if notification.kind == NotificationKind.PLAN_CONFLICTS and notification.period:
        return app_url("/planning", {"from": notification.period.isoformat(), "conflicts": "true"})
    if notification.project is None:
        return app_url("/my-work")
    if comment_anchor:
        return app_url(f"/projects/{notification.project.key}", {"view": "chat"}, comment_anchor)
    return app_url(f"/projects/{notification.project.key}")


def notification_text(notification: Notification, locale: UserLocale) -> str:
    texts = TEXTS[locale]
    values = {
        "name": notification.actor.name if notification.actor else "",
        "key": notification.task.key if notification.task else "",
        "project": notification.project.name if notification.project else "",
    }
    in_chat = notification.task is None
    match notification.kind:
        case NotificationKind.MENTION:
            template = texts["mention_chat" if in_chat else "mention"]
        case NotificationKind.COMMENT:
            template = texts["comment_chat" if in_chat else "comment"]
        case NotificationKind.REACTION:
            template = texts["reaction_chat" if in_chat else "reaction"]
        case NotificationKind.ASSIGNED:
            template = texts["assigned"]
        case NotificationKind.STATUS:
            template = texts["status"]
            status = notification.status
            values["status"] = STATUS_LABELS[locale][status] if status else ""
        case NotificationKind.BUDGET:
            threshold = notification.threshold or 100
            template = texts["budget_used_up" if threshold >= 100 else "budget_near"]
            values["percent"] = str(threshold)
        case NotificationKind.PLAN_CONFLICTS:
            template = texts["plan_conflicts"]
            week = notification.period
            values["week"] = str(week.isocalendar().week) if week else ""
        case NotificationKind.UNBLOCKED:
            template = texts["unblocked"]
        case NotificationKind.DUE_SOON | NotificationKind.OVERDUE:
            template = texts["due_today"]  # not in the digest's news; its own list
    return template.format(**values)


def notification_line(notification: Notification, locale: UserLocale) -> Line:
    if notification.task is not None:
        context = notification.task.title
    elif notification.comment_id is not None:
        context = TEXTS[locale]["project_chat"]
    else:
        context = notification.project.name if notification.project else ""
    return Line(notification_text(notification, locale), context, notification_url(notification))


def due_line(task: Task, today: date, locale: UserLocale) -> Line:
    texts = TEXTS[locale]
    due = task.due_date
    if due is None or due >= today:
        text = texts["due_today"].format(key=task.key)
        badge = (texts["due_today_badge"], WARNING)
    elif due == today - timedelta(days=1):
        text = texts["overdue_yesterday"].format(key=task.key)
        badge = (texts["due_yesterday_badge"], DANGER)
    else:
        text = texts["overdue_since"].format(key=task.key, date=de_date(due))
        badge = (texts["overdue_badge"].format(date=due.strftime("%d.%m.")), DANGER)
    return Line(text, task.title, app_url(f"/tasks/{task.key}"), task.key, badge)


# --- the emails ---------------------------------------------------------------------


def _message(
    user: User, subject: str, text: str, html: str, images: dict[str, bytes] | None = None
) -> EmailMessage:
    settings = get_settings()
    message = EmailMessage()
    message["From"] = settings.mail_from
    message["To"] = formataddr((user.name, user.email))
    message["Subject"] = subject
    # Machine-made: out-of-office replies and the like stay away.
    message["Auto-Submitted"] = "auto-generated"
    message.set_content(text)
    message.add_alternative(html, subtype="html")
    if images:
        # Inline, next to the HTML (`cid:` links): shown without loading anything.
        html_part = message.get_body(("html",))
        assert html_part is not None
        for cid, data in images.items():
            html_part.add_related(data, "image", "png", cid=f"<{cid}>", disposition="inline")
    return message


def _style(**rules: str) -> str:
    """Inline CSS from keyword arguments (`font_size="13px"` → `font-size:13px`)."""
    return ";".join(f"{name.replace('_', '-')}:{value}" for name, value in rules.items())


def _badge(label: str, tone: tuple[str, str]) -> str:
    color, background = tone
    style = _style(
        display="inline-block",
        padding="2px 8px",
        border_radius="6px",
        background=background,
        color=color,
        font_size="12px",
        font_weight="600",
        white_space="nowrap",
    )
    return f'<span style="{style}">{escape(label)}</span>'


def _key_chip(key: str) -> str:
    style = _style(
        display="inline-block",
        padding="1px 6px",
        margin_right="6px",
        border_radius="4px",
        background=SUNKEN,
        color=TEAL,
        font_size="12px",
        font_weight="500",
        font_variant_numeric="tabular-nums",
    )
    return f'<span style="{style}">{escape(key)}</span>'


def _line_html(line: Line) -> str:
    link = _style(color=NAVY, font_weight="600", text_decoration="none")
    muted = _style(color=MUTED, font_size="13px", padding_top="2px")
    if line.key is not None:  # a due task: key, title, badge
        main = f'{_key_chip(line.key)}<a href="{escape(line.url)}" style="{link}">'
        main += f"{escape(line.context)}</a>"
        below = ""
    else:
        main = f'<a href="{escape(line.url)}" style="{link}">{escape(line.text)}</a>'
        below = f'<div style="{muted}">{escape(line.context)}</div>' if line.context else ""
    badge = (
        f'<td align="right" valign="top" style="padding-left:12px">{_badge(*line.badge)}</td>'
        if line.badge
        else ""
    )
    return (
        f'<tr><td style="border-top:1px solid {HAIRLINE};padding:12px 0">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
        f'<td valign="top">{main}{below}</td>{badge}</tr></table></td></tr>'
    )


def _section(title: str, lines: list[Line], more: str | None = None) -> str:
    head = _style(color=MUTED, font_size="13px", font_weight="600", padding="20px 0 8px")
    rows = "".join(_line_html(line) for line in lines)
    tail = (
        f'<tr><td style="border-top:1px solid {HAIRLINE};padding:12px 0;color:{MUTED};'
        f'font-size:13px">{escape(more)}</td></tr>'
        if more
        else ""
    )
    return (
        f'<tr><td style="{head}">{escape(title)}</td></tr>'
        '<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">'
        f"{rows}{tail}</table></td></tr>"
    )


def wordmark_size() -> tuple[int, int] | None:
    """The size the organization's email wordmark is shown at (its PNG scaled to the band's
    height), or None when the built frontend has none (kapok's own brand)."""
    static_dir = get_settings().static_dir
    if static_dir is None:
        return None
    try:
        with (static_dir / "email" / "wordmark.png").open("rb") as file:
            head = file.read(24)
    except OSError:
        return None
    if not head.startswith(PNG_SIGNATURE) or len(head) < 24:
        return None
    width, height = struct.unpack(">II", head[16:24])  # the IHDR chunk comes first
    return round(width * WORDMARK_HEIGHT / height), WORDMARK_HEIGHT


def _header() -> str:
    """The app's lockup: the organization's wordmark and a thin rule if its brand has one,
    then "kapok"."""
    product = _style(color=CLOUD_MINT, font_size="17px", line_height="20px")
    cells = ""
    if (size := wordmark_size()) is not None:
        width, height = size
        image = (
            f'<img src="{escape(app_url(WORDMARK))}" width="{width}" height="{height}" '
            f'alt="" style="display:block;border:0">'
        )
        rule = _style(width="1px", height="16px", background=ON_DARK_MUTED)
        cells = (
            f'<td valign="middle">{image}</td>'
            f'<td valign="middle" style="padding:0 10px"><div style="{rule}"></div></td>'
        )
    return (
        f'<tr><td style="background:{TEAL};border-radius:10px 10px 0 0;padding:16px 24px">'
        '<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
        f'{cells}<td valign="middle" style="{product}">kapok</td>'
        "</tr></table></td></tr>"
    )


def _vacation_box(title: str, people: list[OnVacation]) -> str:
    """Who's on vacation, in a box of its own below the button: news about the team, apart
    from what's yours to do."""
    box = _style(
        background=CLOUD_MINT,
        border=f"1px solid {HAIRLINE}",
        border_radius="8px",
        padding="14px 16px 10px",
    )
    head = _style(color=MUTED, font_size="13px", font_weight="600", padding_bottom="8px")
    chip = _style(
        display="inline-block",
        margin="0 6px 6px 0",
        padding="3px 10px",
        border_radius="999px",
        background=WHITE,
        border=f"1px solid {HAIRLINE}",
        color=TEAL,
        font_size="13px",
        line_height=f"{VACATION_FAULI_SIZE}px",
        white_space="nowrap",
    )
    size = VACATION_FAULI_SIZE
    image = (
        f'<img src="cid:{VACATION_FAULI_CID}" width="{size}" height="{size}" alt="" '
        'style="display:inline-block;vertical-align:middle;border:0;margin-right:6px">'
    )
    chips = "".join(
        f'<span style="{chip}">{image}<span style="vertical-align:middle">'
        f"{escape(vacation_label(p))}</span></span>"
        for p in people
    )
    return (
        f'<tr><td style="padding-top:28px"><div style="{box}">'
        f'<div style="{head}">{escape(title)}</div><div>{chips}</div></div></td></tr>'
    )


def _page(
    heading: str,
    preview: str,
    blocks: list[str],
    button: tuple[str, str],
    footer: str,
    after: str = "",
) -> str:
    """The frame: band, card with heading, `blocks`, the button and `after`, footer below."""
    label, url = button
    hidden = _style(
        display="none", max_height="0", overflow="hidden", opacity="0", color="transparent"
    )
    button_style = _style(
        display="inline-block",
        background=ORANGE,
        color=NAVY,
        font_weight="600",
        text_decoration="none",
        padding="10px 18px",
        border_radius="6px",
    )
    card = _style(
        background=WHITE,
        border=f"1px solid {HAIRLINE}",
        border_top="0",
        border_radius="0 0 10px 10px",
        padding="24px",
    )
    return (
        '<!doctype html><html><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width">'
        '<meta name="color-scheme" content="light">'
        '<meta name="supported-color-schemes" content="light"></head>'
        f'<body style="margin:0;padding:0;background:{CLOUD_MINT}">'
        # What mail apps show next to the subject in the inbox.
        f'<div style="{hidden}">{escape(preview)}</div>'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="background:{CLOUD_MINT};font-family:{FONT};font-size:14px;line-height:1.5;'
        f'color:{TEAL}"><tr><td align="center" style="padding:24px 16px">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        'style="max-width:560px">'
        f"{_header()}"
        f'<tr><td style="{card}">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">'
        f'<tr><td style="font-size:20px;line-height:1.3;font-weight:600;color:{NAVY};'
        f'padding-bottom:8px">{escape(heading)}</td></tr>'
        f"{''.join(blocks)}"
        f'<tr><td style="padding-top:24px"><a href="{escape(url)}" style="{button_style}">'
        f"{escape(label)}</a></td></tr>"
        f"{after}"
        "</table></td></tr>"
        f'<tr><td style="padding:16px 24px;font-size:12px;color:{MUTED}">{escape(footer)}'
        "</td></tr>"
        "</table></td></tr></table></body></html>"
    )


def _lines_text(lines: list[Line]) -> str:
    return "\n\n".join(f"{line.text}\n{line.context}\n{line.url}" for line in lines)


def mention_email(user: User, notification: Notification) -> EmailMessage:
    """One mention, with the start of the message and a link to it."""
    texts = TEXTS[user.locale]
    line = notification_line(notification, user.locale)
    quote = excerpt(notification.comment.body_md) if notification.comment else ""
    context = _style(color=MUTED, padding_bottom="16px")
    blocks = [f'<tr><td style="{context}">{escape(line.context)}</td></tr>']
    if quote:
        quote_style = _style(
            background=SUNKEN, border_radius="6px", padding="12px 16px", color=TEAL
        )
        blocks.append(f'<tr><td style="{quote_style}">{escape(quote)}</td></tr>')
    html = _page(
        line.text, quote or line.context, blocks, (texts["open"], line.url), texts["footer"]
    )
    text = "\n\n".join(
        part
        for part in (line.context, quote, f"{texts['open']}: {line.url}", texts["footer"])
        if part
    )
    return _message(user, line.text, text, html)


def digest_email(
    user: User,
    today: date,
    due: list[Line],
    news: list[Line],
    more: int,
    missing: MissingHours | None = None,
    on_vacation: list[OnVacation] | None = None,
) -> EmailMessage:
    """The morning summary: hours still missing on the last workday (if any), tasks due
    today or overdue, then what's new; below the button, apart, who's on vacation."""
    texts = TEXTS[user.locale]
    first_name = user.name.split(" ")[0]
    heading = texts["greeting"].format(name=first_name)
    more_text = texts["more"].format(count=more) if more else None
    blocks = [f'<tr><td style="color:{TEAL}">{escape(texts["digest_intro"])}</td></tr>']
    text_parts = [heading, texts["digest_intro"]]
    if missing is not None:
        line = missing_line(missing, user.locale)
        blocks.append(_section(texts["missing_title"], [line]))
        text_parts += [texts["missing_title"].upper(), _lines_text([line])]
    if due:
        blocks.append(_section(texts["due"], due))
        text_parts += [texts["due"].upper(), _lines_text(due)]
    if news:
        blocks.append(_section(texts["news"], news, more_text))
        text_parts += [texts["news"].upper(), _lines_text(news)]
        if more_text:
            text_parts.append(more_text)
    if missing is None and not due and not news:
        # Only who's on vacation to tell.
        nothing = _style(color=MUTED, padding_top="20px")
        blocks.append(f'<tr><td style="{nothing}">{escape(texts["nothing_due"])}</td></tr>')
        text_parts.append(texts["nothing_due"])
    url = app_url("/my-work")
    after = ""
    images: dict[str, bytes] = {}
    if on_vacation:
        images[VACATION_FAULI_CID] = fauli.png(fauli.VACATION_FACE, scale=4)
        after = _vacation_box(texts["on_vacation"], on_vacation)
        names = "\n".join(f"- {vacation_label(person)}" for person in on_vacation)
        text_parts += ["—", f"{texts['on_vacation'].upper()}\n{names}"]
    text_parts += [f"{texts['open_app']}: {url}", texts["footer"]]
    preview = texts["digest_preview"].format(due=len(due), news=len(news) + more)
    if missing is not None:
        short = hours(missing.short_minutes)
        preview = f"{texts['missing_preview'].format(missing=short)} · {preview}"
    html = _page(heading, preview, blocks, (texts["open_app"], url), texts["footer"], after)
    subject = texts["digest_subject"].format(date=de_date(today))
    return _message(user, subject, "\n\n".join(text_parts), html, images)
