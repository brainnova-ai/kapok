"""Sending an email: through an SMTP relay (production: the Google Workspace relay,
`smtp-relay.gmail.com:587`), with STARTTLS and no login, since the relay accepts mail
from the VM's IP address. Without `SMTP_HOST`, and always outside production, the emails
only go to the log, so local development never mails anyone. Behind a protocol, so the
tests can stand in for the relay."""

import logging
import smtplib
import ssl
from email.message import EmailMessage
from typing import Protocol
from urllib.parse import urlsplit

import anyio

from kapok.config import get_settings

TIMEOUT_SECONDS = 20

log = logging.getLogger(__name__)


class MailError(Exception):
    """The relay refused the email or couldn't be reached."""


class Mailer(Protocol):
    async def send(self, message: EmailMessage) -> None: ...


class LogMailer:
    """Writes the email to the log instead of sending it."""

    async def send(self, message: EmailMessage) -> None:
        body = message.get_body(("plain",))
        text = body.get_content() if body is not None else ""
        log.info("Email to %s: %s\n%s", message["To"], message["Subject"], text)


class SmtpMailer:
    def __init__(self, host: str, port: int, helo: str) -> None:
        self.host = host
        self.port = port
        # Google's relay turns away a greeting with a name like "localhost" or a
        # container's id, so the app greets with its own host name.
        self.helo = helo

    def _deliver(self, message: EmailMessage) -> None:
        with smtplib.SMTP(
            self.host, self.port, local_hostname=self.helo, timeout=TIMEOUT_SECONDS
        ) as smtp:
            smtp.starttls(context=ssl.create_default_context())
            smtp.send_message(message)

    async def send(self, message: EmailMessage) -> None:
        try:
            await anyio.to_thread.run_sync(self._deliver, message)
        except (smtplib.SMTPException, OSError) as error:
            raise MailError(f"sending failed: {error}") from error


# Tests stand in for the relay here (use_mailer).
_override: Mailer | None = None


def use_mailer(mailer: Mailer | None) -> None:
    global _override
    _override = mailer


def get_mailer() -> Mailer:
    """The relay when it's set up in production, else the log."""
    if _override is not None:
        return _override
    settings = get_settings()
    if settings.smtp_host is None or settings.env != "production":
        return LogMailer()
    helo = urlsplit(settings.public_url).hostname or "localhost"
    return SmtpMailer(settings.smtp_host, settings.smtp_port, helo)
