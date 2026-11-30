from pathlib import Path

import httpx2
import pytest
from fastapi import FastAPI

from kapok.frontend import serve_frontend

pytestmark = [pytest.mark.anyio, pytest.mark.fresh_app]  # mounts the frontend


@pytest.fixture
def static_dir(tmp_path: Path, app: FastAPI) -> Path:
    """A built frontend, served by the test app."""
    (tmp_path / "index.html").write_text("<html>app</html>", encoding="utf-8")
    (tmp_path / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "index-abc123.js").write_text("console.log(1)", encoding="utf-8")
    serve_frontend(app, tmp_path)
    return tmp_path


@pytest.mark.usefixtures("static_dir")
@pytest.mark.parametrize("path", ["/", "/projects/123", "/time?week=2026-W44"])
async def test_app_pages_get_index_html(client: httpx2.AsyncClient, path: str) -> None:
    response = await client.get(path)

    assert response.status_code == 200
    assert response.text == "<html>app</html>"
    assert response.headers["cache-control"] == "no-cache"


@pytest.mark.usefixtures("static_dir")
async def test_files_are_served(client: httpx2.AsyncClient) -> None:
    favicon = await client.get("/favicon.svg")
    script = await client.get("/assets/index-abc123.js")

    assert favicon.text == "<svg/>"
    assert favicon.headers["cache-control"] == "no-cache"
    assert script.text == "console.log(1)"
    assert "immutable" in script.headers["cache-control"]


@pytest.mark.usefixtures("static_dir")
async def test_missing_assets_are_not_found(client: httpx2.AsyncClient) -> None:
    response = await client.get("/assets/index-old.js")

    assert response.status_code == 404


@pytest.mark.usefixtures("static_dir")
async def test_files_outside_the_directory_are_not_served(
    client: httpx2.AsyncClient, static_dir: Path
) -> None:
    (static_dir.parent / "secret.txt").write_text("secret", encoding="utf-8")

    response = await client.get("/%2E%2E/secret.txt")

    assert "secret" not in response.text


@pytest.mark.usefixtures("static_dir")
async def test_api_routes_still_work(client: httpx2.AsyncClient) -> None:
    health = await client.get("/api/health")
    missing_route = await client.get("/api/nothing-here")
    missing_record = await client.get("/api/customers/0190c0de-0000-7000-8000-000000000000")
    wrong_method = await client.post("/api/health")

    assert health.json() == {"status": "ok"}
    assert missing_route.status_code == 404
    assert missing_route.json() == {"detail": "Not Found"}
    assert missing_record.status_code == 404
    assert missing_record.json() == {"detail": {"code": "customer_not_found"}}
    assert wrong_method.status_code == 405


@pytest.mark.usefixtures("static_dir")
async def test_other_methods_are_not_answered_with_the_app(client: httpx2.AsyncClient) -> None:
    response = await client.post("/projects")

    assert response.status_code == 404
