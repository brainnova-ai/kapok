from fastapi import APIRouter
from pydantic import BaseModel

from kapok.config import get_settings

router = APIRouter(prefix="/instance", tags=["instance"])


class InstanceRead(BaseModel):
    """What the pages say about this installation."""

    # The Google Workspace domain whose accounts sign in (e.g. "example.com"); null when
    # none is set, as in local development: then any address can be added.
    sign_in_domain: str | None
    # The address kapok's emails come from; null when it sends none.
    mail_sender: str | None
    # Where this installation's source code is (`SOURCE_URL`).
    source_url: str
    # Whether a jour fixe is split across projects here (`JOUR_FIXE`).
    jour_fixe: bool


@router.get("")
async def get_instance() -> InstanceRead:
    """Settings of this installation that its pages show. Needs no sign-in: the sign-in
    page names the domain."""
    settings = get_settings()
    return InstanceRead(
        sign_in_domain=settings.google_domain,
        mail_sender=settings.mail_sender if settings.smtp_host is not None else None,
        source_url=settings.source_url,
        jour_fixe=settings.jour_fixe,
    )
