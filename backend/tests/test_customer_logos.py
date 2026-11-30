"""Customer logos (KF-13): the website's icon, fetched once and stored, or an uploaded
image; and how the fetcher keeps to public addresses."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx2
import pytest
from fastapi import FastAPI

from kapok.customers import favicon
from kapok.customers.favicon import Icon, WebFaviconFetcher, icon_candidates, icon_type
from kapok.files.storage import LocalStorage, NoStorage, get_storage

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


class FakeFetcher:
    def __init__(self) -> None:
        self.icons: dict[str, Icon] = {}
        self.asked: list[str] = []

    async def fetch(self, website: str) -> Icon | None:
        self.asked.append(website)
        return self.icons.get(website)


@pytest.fixture
def fetcher() -> Iterator[FakeFetcher]:
    fake = FakeFetcher()
    favicon.use_fetcher(fake)
    yield fake
    favicon.use_fetcher(None)


@pytest.fixture
def folder(app: FastAPI, tmp_path: Path) -> Path:
    app.dependency_overrides[get_storage] = lambda: LocalStorage(tmp_path)
    return tmp_path


async def test_the_website_s_icon_becomes_the_logo(
    client: httpx2.AsyncClient, fetcher: FakeFetcher, folder: Path
) -> None:
    fetcher.icons["acme.de"] = Icon(PNG, "image/png")
    response = await client.post("/api/customers", json={"name": "ACME", "website": "acme.de"})
    customer = response.json()
    assert customer["website"] == "acme.de"
    assert customer["logo_from_website"] is True
    logo = await client.get(customer["logo_url"])
    assert (logo.status_code, logo.content) == (200, PNG)

    # The project's customer brings it along, for the lists.
    project = await client.post(
        "/api/projects", json={"customer_id": customer["id"], "name": "Website"}
    )
    assert project.json()["customer"]["logo_url"] == customer["logo_url"]

    # A new website brings its icon; one without an icon leaves no logo.
    url = f"/api/customers/{customer['id']}"
    changed = (await client.patch(url, json={"website": "acme.com"})).json()
    assert (changed["logo_url"], changed["logo_from_website"]) == (None, False)
    assert fetcher.asked == ["acme.de", "acme.com"]
    # Saving without a new website doesn't fetch again.
    await client.patch(url, json={"name": "ACME GmbH", "website": "acme.com"})
    assert fetcher.asked == ["acme.de", "acme.com"]


async def test_an_uploaded_logo_stays_until_removed(
    client: httpx2.AsyncClient, fetcher: FakeFetcher, folder: Path
) -> None:
    fetcher.icons["acme.de"] = Icon(PNG, "image/png")
    customer = (await client.post("/api/customers", json={"name": "ACME"})).json()
    assert customer["logo_url"] is None
    upload = await client.post("/api/files", files={"file": ("logo.png", PNG, "image/png")})
    url = f"/api/customers/{customer['id']}"

    changed = (await client.patch(url, json={"logo_file_id": upload.json()["id"]})).json()
    assert changed["logo_url"] == f"/api/files/{upload.json()['id']}"
    assert changed["logo_from_website"] is False
    # A website doesn't replace a logo uploaded by hand.
    changed = (await client.patch(url, json={"website": "acme.de"})).json()
    assert changed["logo_url"] == f"/api/files/{upload.json()['id']}"
    assert fetcher.asked == []

    removed = (await client.patch(url, json={"logo_file_id": None})).json()
    assert removed["logo_url"] is None
    refreshed = (await client.post(f"{url}/logo/refresh")).json()
    assert refreshed["logo_from_website"] is True


async def test_only_free_images_can_be_logos(
    client: httpx2.AsyncClient, fetcher: FakeFetcher, folder: Path
) -> None:
    customer = (await client.post("/api/customers", json={"name": "ACME"})).json()
    project = await client.post(
        "/api/projects", json={"customer_id": customer["id"], "name": "Website"}
    )
    attached = await client.post(
        "/api/files",
        files={"file": ("logo.png", PNG, "image/png")},
        data={"project_id": project.json()["id"]},
    )
    url = f"/api/customers/{customer['id']}"
    for file_id in (attached.json()["id"], "0199a0c0-0000-7000-8000-000000000000"):
        response = await client.patch(url, json={"logo_file_id": file_id})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "customer_logo_invalid"

    missing = await client.post(f"{url}/logo/refresh")  # no website
    assert missing.json()["detail"]["code"] == "customer_logo_not_found"


def test_the_best_icon_comes_first() -> None:
    page = """<html><head>
      <link rel="icon" href="/favicon-16.png" sizes="16x16">
      <link rel="icon" href="/favicon-96.png" sizes="96x96">
      <link rel="icon" type="image/svg+xml" href="/icon.svg">
      <link rel="apple-touch-icon" href="https://cdn.acme.de/touch.png">
    </head></html>"""
    assert icon_candidates(page, "https://acme.de/home") == [
        "https://cdn.acme.de/touch.png",
        "https://acme.de/favicon-96.png",
        "https://acme.de/favicon-16.png",
        "https://acme.de/apple-touch-icon.png",
        "https://acme.de/favicon.ico",
    ]
    assert icon_candidates("<not html", "https://acme.de") == [
        "https://acme.de/apple-touch-icon.png",
        "https://acme.de/favicon.ico",
    ]


def test_icons_are_images_kapok_can_show() -> None:
    assert icon_type(PNG) == "image/png"
    assert icon_type(b"\x00\x00\x01\x00rest") == "image/x-icon"
    assert icon_type(b"<svg onload=alert(1)>") is None
    assert favicon.website_url("acme.de") == "https://acme.de"
    assert favicon.website_url("ftp://acme.de") is None


@pytest.mark.parametrize(
    ("url", "addresses", "allowed"),
    [
        ("https://acme.de", ["93.184.215.14"], True),
        ("https://acme.de", ["127.0.0.1"], False),
        ("https://acme.de", ["10.0.0.5"], False),
        ("https://acme.de", ["93.184.215.14", "192.168.1.1"], False),
        ("https://acme.de", ["::1"], False),
        ("https://acme.de", ["169.254.169.254"], False),  # cloud metadata
        ("https://acme.de:8443", ["93.184.215.14"], False),
        ("file:///etc/passwd", [], False),
    ],
)
async def test_only_public_addresses_are_fetched(
    monkeypatch: pytest.MonkeyPatch, url: str, addresses: list[str], allowed: bool
) -> None:
    async def resolve(_host: str) -> list[str]:
        return addresses

    monkeypatch.setattr(favicon, "_addresses", resolve)
    assert await WebFaviconFetcher()._allowed(url) is allowed  # pyright: ignore[reportPrivateUsage]


async def test_a_logo_that_cant_be_stored_doesnt_stop_the_customer(
    client: httpx2.AsyncClient, app: FastAPI, fetcher: FakeFetcher
) -> None:
    fetcher.icons["acme.de"] = Icon(PNG, "image/png")
    app.dependency_overrides[get_storage] = NoStorage  # production without a bucket
    response = await client.post("/api/customers", json={"name": "ACME", "website": "acme.de"})
    assert response.status_code == 201
    assert response.json()["logo_url"] is None
