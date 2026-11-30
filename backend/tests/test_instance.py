from collections.abc import Iterator

import httpx2
import pytest
from fastapi import FastAPI

from kapok.config import get_settings
from kapok.users.deps import get_current_user

pytestmark = pytest.mark.anyio


@pytest.fixture
def signed_out(app: FastAPI) -> Iterator[None]:
    current_user = app.dependency_overrides.pop(get_current_user)
    yield
    app.dependency_overrides[get_current_user] = current_user


@pytest.fixture
def settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[pytest.MonkeyPatch]:
    yield monkeypatch
    get_settings.cache_clear()


async def test_shows_the_domain_and_sender_without_sign_in(
    client: httpx2.AsyncClient, signed_out: None, settings: pytest.MonkeyPatch
) -> None:
    settings.setenv("GOOGLE_DOMAIN", "example.com")
    settings.setenv("SMTP_HOST", "smtp.example.com")
    settings.setenv("MAIL_SENDER", "kapok@example.com")
    settings.setenv("SOURCE_URL", "https://example.com/kapok")
    get_settings.cache_clear()

    response = await client.get("/api/instance")

    assert response.status_code == 200, response.text
    assert response.json() == {
        "sign_in_domain": "example.com",
        "mail_sender": "kapok@example.com",
        "source_url": "https://example.com/kapok",
        "jour_fixe": True,
    }


async def test_no_sender_without_a_mail_host(
    client: httpx2.AsyncClient, settings: pytest.MonkeyPatch
) -> None:
    # Emails only go to the log then, so the pages don't name an address.
    settings.setenv("GOOGLE_DOMAIN", "")
    settings.setenv("SMTP_HOST", "")
    settings.setenv("MAIL_SENDER", "kapok@example.com")
    get_settings.cache_clear()

    response = await client.get("/api/instance")

    body = response.json()
    assert (body["sign_in_domain"], body["mail_sender"]) == (None, None)
