import base64
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import httpx2
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI

from kapok.files import service
from kapok.files.storage import (
    BucketStorage,
    LocalStorage,
    NoStorage,
    get_storage,
    key_json,
)

pytestmark = pytest.mark.anyio

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
def folder(app: FastAPI, tmp_path: Path) -> Path:
    """Uploads go to a temporary folder."""
    app.dependency_overrides[get_storage] = lambda: LocalStorage(tmp_path)
    return tmp_path


def stored(folder: Path) -> list[str]:
    return [path.name for path in folder.iterdir()]


async def upload(
    client: httpx2.AsyncClient, data: bytes, name: str = "image.png", claimed: str = "image/png"
) -> httpx2.Response:
    return await client.post("/api/files", files={"file": (name, data, claimed)})


async def test_upload_and_serve_an_image(client: httpx2.AsyncClient, folder: Path) -> None:
    response = await upload(client, PNG, name="Bildschirmfoto.png")

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["name"] == "Bildschirmfoto.png"
    assert body["content_type"] == "image/png"
    assert body["size_bytes"] == len(PNG)
    assert body["url"] == f"/api/files/{body['id']}"
    # Stored under its id, not its name.
    assert (folder / body["id"]).read_bytes() == PNG

    served = await client.get(body["url"])
    assert served.status_code == 200
    assert served.content == PNG
    assert served.headers["content-type"] == "image/png"
    assert served.headers["x-content-type-options"] == "nosniff"
    assert served.headers["cache-control"].startswith("private")


async def test_the_content_decides_the_type(client: httpx2.AsyncClient, folder: Path) -> None:
    # A JPEG sent as PNG is stored as JPEG; text sent as PNG, or an SVG, is refused.
    jpeg = await upload(client, b"\xff\xd8\xff\xe0" + b"\x00" * 16)
    assert jpeg.json()["content_type"] == "image/jpeg"

    for data in [b"<script>alert(1)</script>", b'<svg xmlns="http://www.w3.org/2000/svg"/>']:
        refused = await upload(client, data)
        assert refused.status_code == 415
        assert refused.json() == {"detail": {"code": "file_type_unsupported"}}
    assert len(stored(folder)) == 1


async def test_too_large_is_refused(client: httpx2.AsyncClient, folder: Path) -> None:
    response = await upload(client, PNG + b"\x00" * service.MAX_BYTES)

    assert response.status_code == 413
    assert response.json() == {"detail": {"code": "file_too_large"}}
    assert stored(folder) == []


async def test_unknown_file_is_not_found(client: httpx2.AsyncClient, folder: Path) -> None:
    response = await client.get("/api/files/0197f000-0000-7000-8000-000000000000")

    assert response.status_code == 404
    assert response.json() == {"detail": {"code": "file_not_found"}}


async def test_without_storage_uploads_are_unavailable(
    app: FastAPI, client: httpx2.AsyncClient
) -> None:
    app.dependency_overrides[get_storage] = NoStorage

    response = await upload(client, PNG)

    assert response.status_code == 503
    assert response.json() == {"detail": {"code": "files_unavailable"}}


def test_sniff() -> None:
    assert service.sniff(b"GIF89a....") == "image/gif"
    assert service.sniff(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "image/webp"
    assert service.sniff(b"%PDF-1.7") is None


def test_the_key_comes_as_json_or_base64() -> None:
    assert key_json('{"a": 1}') == '{"a": 1}'
    assert key_json(base64.b64encode(b'{"a": 1}').decode()) == '{"a": 1}'
    with pytest.raises(ValueError, match="neither JSON nor base64"):
        key_json("not a key!")


def fake_service_account() -> str:
    """A service account key nobody has: signing needs no request to Google."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    return json.dumps(
        {
            "type": "service_account",
            "project_id": "kapok-test",
            "private_key_id": "test",
            "private_key": pem,
            "client_email": "kapok-files@kapok-test.iam.gserviceaccount.com",
            "client_id": "1",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    )


async def test_the_bucket_serves_a_short_lived_signed_link() -> None:
    # The key as the VM's env file has it: base64, one line.
    key = base64.b64encode(fake_service_account().encode()).decode()
    bucket = BucketStorage("kapok-files", key)

    response = await bucket.serve("0197f000-0000-7000-8000-000000000000", "image/png", "inline")

    assert response.status_code == 307
    assert response.headers["cache-control"] == "private, max-age=240"
    link = urlsplit(response.headers["location"])
    assert link.hostname == "storage.googleapis.com"
    assert link.path == "/kapok-files/0197f000-0000-7000-8000-000000000000"
    query = parse_qs(link.query)
    assert query["X-Goog-Expires"] == ["300"]
    assert query["response-content-type"] == ["image/png"]
    assert "X-Goog-Signature" in query


async def make_task(client: httpx2.AsyncClient) -> dict[str, str]:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    project = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    task = await client.post(
        "/api/tasks", json={"project_id": project.json()["id"], "title": "Angebot"}
    )
    return {"task_id": task.json()["id"], "project_id": project.json()["id"]}


async def attach(
    client: httpx2.AsyncClient, task_id: str, data: bytes, name: str
) -> httpx2.Response:
    return await client.post(
        "/api/files",
        files={"file": (name, data, "application/octet-stream")},
        data={"task_id": task_id},
    )


async def test_attachments_on_a_task_and_its_project(
    client: httpx2.AsyncClient, folder: Path
) -> None:
    ids = await make_task(client)
    pdf = await attach(client, ids["task_id"], b"%PDF-1.7 ...", "Angebot.pdf")
    sheet = await attach(client, ids["task_id"], b"a;b\n1;2\n", "Zahlen März.csv")
    assert pdf.status_code == sheet.status_code == 201
    assert pdf.json()["content_type"] == "application/pdf"
    assert sheet.json()["content_type"] == "application/octet-stream"

    listed = await client.get("/api/files", params={"task_id": ids["task_id"]})
    assert [f["name"] for f in listed.json()] == ["Zahlen März.csv", "Angebot.pdf"]
    first = listed.json()[0]
    assert (first["task"]["key"], first["uploaded_by"]["name"]) == ("WEB-1", "Tester")
    by_project = await client.get("/api/files", params={"project_id": ids["project_id"]})
    assert len(by_project.json()) == 2

    # PDFs open in the browser, other files are saved under their name.
    shown = await client.get(pdf.json()["url"])
    assert shown.headers["content-disposition"] == "inline"
    saved = await client.get(sheet.json()["url"])
    assert saved.headers["content-disposition"] == (
        "attachment; filename=\"Zahlen M_rz.csv\"; filename*=UTF-8''Zahlen%20M%C3%A4rz.csv"
    )
    assert saved.headers["content-type"] == "application/octet-stream"
    forced = await client.get(pdf.json()["url"], params={"download": "1"})
    assert forced.headers["content-disposition"].startswith("attachment;")

    # Archived: gone from the lists and not served, until it's brought back.
    archived = await client.patch(sheet.json()["url"], json={"archived": True})
    assert archived.status_code == 204
    listed = await client.get("/api/files", params={"task_id": ids["task_id"]})
    assert [f["name"] for f in listed.json()] == ["Angebot.pdf"]
    assert (await client.get(sheet.json()["url"])).status_code == 404
    await client.patch(sheet.json()["url"], json={"archived": False})
    assert (await client.get(sheet.json()["url"])).status_code == 200

    # The project's list leaves out archived tasks.
    await client.patch(f"/api/tasks/{ids['task_id']}", json={"archived": True})
    by_project = await client.get("/api/files", params={"project_id": ids["project_id"]})
    assert by_project.json() == []


async def test_attachment_limits(client: httpx2.AsyncClient, folder: Path) -> None:
    ids = await make_task(client)
    # Bigger than an image may be, but fine for an attachment.
    big = await attach(client, ids["task_id"], b"x" * (service.MAX_BYTES + 1), "export.zip")
    assert big.status_code == 201
    too_big = await attach(
        client, ids["task_id"], b"x" * (service.ATTACHMENT_MAX_BYTES + 1), "huge.zip"
    )
    assert too_big.status_code == 413
    unknown = await attach(client, "0197f000-0000-7000-8000-000000000000", b"x", "a.txt")
    assert unknown.json() == {"detail": {"code": "task_not_found"}}
    # Without a task only images, and only attachments can be archived.
    image = await upload(client, PNG)
    refused = await client.patch(image.json()["url"], json={"archived": True})
    assert refused.status_code == 404
    missing = await client.get("/api/files")
    assert missing.json() == {"detail": {"code": "file_filter_missing"}}


async def test_project_files_and_links(client: httpx2.AsyncClient, folder: Path) -> None:
    ids = await make_task(client)
    task_file = await attach(client, ids["task_id"], b"%PDF-1.7", "Angebot.pdf")
    own = await client.post(
        "/api/files",
        files={"file": ("Rahmenvertrag.docx", b"PK\x03\x04 word", "application/msword")},
        data={"project_id": ids["project_id"]},
    )
    assert own.status_code == 201, own.text
    link = await client.post(
        "/api/files/links",
        json={
            "project_id": ids["project_id"],
            "url": "https://drive.google.com/file/d/abc/view",
            "name": "Konzept (Drive)",
        },
    )
    assert link.status_code == 201, link.text
    bare = await client.post(
        "/api/files/links",
        json={"project_id": ids["project_id"], "url": " https://docs.google.com/x "},
    )
    assert bare.json()["name"] == "https://docs.google.com/x"
    for wrong in ["http://example.com", "javascript:alert(1)", "https://"]:
        refused = await client.post(
            "/api/files/links", json={"project_id": ids["project_id"], "url": wrong}
        )
        assert refused.status_code == 422, wrong

    listed = (await client.get("/api/files", params={"project_id": ids["project_id"]})).json()
    by_name = {f["name"]: f for f in listed}
    assert set(by_name) == {
        "Angebot.pdf",
        "Rahmenvertrag.docx",
        "Konzept (Drive)",
        bare.json()["name"],
    }
    assert by_name["Angebot.pdf"]["task"]["key"] == "WEB-1"
    assert by_name["Rahmenvertrag.docx"]["task"] is None
    assert by_name["Konzept (Drive)"]["link_url"] == "https://drive.google.com/file/d/abc/view"
    # The task's own list has only its file.
    on_task = (await client.get("/api/files", params={"task_id": ids["task_id"]})).json()
    assert [f["id"] for f in on_task] == [task_file.json()["id"]]

    # A link opens where it points; project files are archived like task files.
    opened = await client.get(link.json()["url"])
    assert opened.status_code == 307
    assert opened.headers["location"] == "https://drive.google.com/file/d/abc/view"
    archived = await client.patch(own.json()["url"], json={"archived": True})
    assert archived.status_code == 204
    left = (await client.get("/api/files", params={"project_id": ids["project_id"]})).json()
    assert "Rahmenvertrag.docx" not in {f["name"] for f in left}
