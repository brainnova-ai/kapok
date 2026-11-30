from email.utils import formataddr
from functools import lru_cache
from pathlib import Path
from typing import Literal, Self

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """App settings, read from environment variables (and `.env` in local development)."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    env: Literal["local", "test", "production"] = "local"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    # `json` in production: one JSON object per line, for the log collector (logs.py).
    log_format: Literal["text", "json"] = "text"

    database_url: str
    test_database_url: str | None = None

    # Decides which day a timer entry counts for (the team works in one time zone).
    time_zone: str = "Europe/Berlin"
    # The German state whose public holidays count for everyone; a wrong code stops the
    # app at startup instead of failing every capacity request.
    holiday_state: Literal[
        "BB",
        "BE",
        "BW",
        "BY",
        "HB",
        "HE",
        "HH",
        "MV",
        "NI",
        "NW",
        "RP",
        "SH",
        "SL",
        "SN",
        "ST",
        "TH",
    ] = "BW"

    # The address people open the app at; Google sends them back to
    # <public_url>/api/auth/callback. Locally that's Vite's dev server.
    public_url: str = "http://localhost:5173"

    # Google sign-in: the OAuth client (Google Auth Platform, audience "Internal") and the
    # Workspace domain whose accounts may sign in (e.g. "example.com"). Required in
    # production. Without a domain, people can be added with any address and nobody can
    # sign in with Google (local development, where the dev user needs neither).
    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_domain: str | None = None

    # Host names the MCP endpoint (/api/mcp/) answers to; others get a 421, which guards
    # against DNS rebinding. Production adds its own host here.
    mcp_allowed_hosts: list[str] = ["localhost", "localhost:*", "127.0.0.1", "127.0.0.1:*"]

    # The built frontend (frontend/dist); when set and present, the app serves it next to
    # the API (production image). Local development uses Vite's dev server instead.
    static_dir: Path | None = None

    # Uploaded files (files/): a private Google Cloud Storage bucket and its service
    # account's key (the JSON file's content, base64-encoded or as is) in production; else
    # a folder, by default `uploads/` outside production. Production without a bucket
    # refuses uploads.
    files_bucket: str | None = None
    files_credentials: str | None = None
    files_dir: Path | None = None

    # Google Calendar (google_calendar/): the key Google's refresh tokens are encrypted
    # with (`python -m kapok.google_calendar.crypto` makes one). Without it, nobody
    # can connect a calendar. The OAuth client is the sign-in's.
    calendar_token_key: str | None = None

    # Email (mail/): mentions and the morning digest, sent as `mail_sender` through an SMTP
    # relay with STARTTLS and no login: the Google Workspace relay, which accepts mail from
    # the VM's IP address. Without a host, emails are only written to the log (always so
    # outside production).
    smtp_host: str | None = None
    smtp_port: int = 587
    # Required with a host in production (e.g. "kapok@example.com").
    mail_sender: str | None = None
    mail_sender_name: str = "kapok"

    # GitHub (github/): the secret the organization's webhook signs its deliveries with.
    # Without it, the webhook answers 404.
    github_webhook_secret: str | None = None

    # Optional: a jour fixe (a team meeting about several projects) split across projects
    # in one go ("Jour fixe" in the time dialog, Claude's book_jour_fixe); every new customer
    # project then gets a "Jour fixe" task to book its share on. Off by default.
    jour_fixe: bool = False

    # Where this installation's source code is (shown in the user menu). The AGPL asks
    # whoever runs a changed kapok to offer its users that changed code: point this at it.
    source_url: str = "https://github.com/brainnova-ai/kapok"

    # Local development only: every request runs as this user (see users/deps.py).
    dev_user_email: str | None = None
    dev_user_name: str = "Dev User"

    @field_validator(
        "google_client_id",
        "google_client_secret",
        "google_domain",
        "mail_sender",
        "dev_user_email",
        "files_bucket",
        "files_credentials",
        "calendar_token_key",
        "smtp_host",
        "github_webhook_secret",
    )
    @classmethod
    def empty_means_unset(cls, value: str | None) -> str | None:
        # `KEY=` in an env file reads as "", which should count as not set.
        return value or None

    @model_validator(mode="after")
    def require_sign_in_in_production(self) -> Self:
        if self.env == "production":
            if self.google_client_id is None or self.google_client_secret is None:
                raise ValueError("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required")
            if not self.public_url.startswith("https://"):
                raise ValueError("PUBLIC_URL must be an https:// address")
            # Without a domain no account would be accepted: say so at startup instead.
            if self.google_domain is None:
                raise ValueError("GOOGLE_DOMAIN is required")
            if self.smtp_host is not None and self.mail_sender is None:
                raise ValueError("MAIL_SENDER is required with SMTP_HOST")
        return self

    @property
    def mail_from(self) -> str:
        """The From header of kapok's emails. Without a sender (no SMTP_HOST), emails only
        go to the log, under a placeholder address."""
        return formataddr((self.mail_sender_name, self.mail_sender or "kapok@localhost"))


@lru_cache
def get_settings() -> Settings:
    # Required fields come from the environment, which static type checkers cannot see.
    return Settings()  # pyright: ignore[reportCallIssue]
