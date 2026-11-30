"""Where uploaded files live: a folder in local development, a private Google Cloud
Storage bucket in production. Files are stored under their id, never their name."""

import base64
import binascii
import json
from datetime import timedelta
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Protocol

import anyio
from fastapi import Depends, Response, status
from fastapi.responses import RedirectResponse
from google.cloud import storage  # pyright: ignore[reportMissingTypeStubs]
from google.oauth2 import service_account

from kapok.config import get_settings
from kapok.errors import api_error

UNAVAILABLE = "files_unavailable"

# How long a link to a file in the bucket works. The browser asks the app again after
# that, which checks the sign-in again: a link passed on is soon worthless.
SIGNED_URL_TTL = timedelta(minutes=5)
# Locally a file never changes under its id, so the browser may keep it.
LOCAL_CACHE = "private, max-age=31536000, immutable"
# Shorter than the signed URL, so a remembered redirect never points at an expired link.
REDIRECT_CACHE = "private, max-age=240"


class FileStorage(Protocol):
    async def save(self, key: str, data: bytes, content_type: str) -> None: ...

    async def serve(self, key: str, content_type: str, disposition: str) -> Response:
        """The response a browser gets for the file (after the sign-in check): shown
        (`inline`) or saved (`attachment; filename=…`)."""
        ...


def _file_headers(cache: str, disposition: str) -> dict[str, str]:
    return {
        "Cache-Control": cache,
        "Content-Disposition": disposition,
        # Served as the type it was checked to be, never sniffed as something else.
        "X-Content-Type-Options": "nosniff",
    }


class LocalStorage:
    """A folder on disk: for local development and the tests."""

    def __init__(self, root: Path) -> None:
        self.root = root

    async def save(self, key: str, data: bytes, content_type: str) -> None:
        path = anyio.Path(self.root / key)
        await path.parent.mkdir(parents=True, exist_ok=True)
        await path.write_bytes(data)

    async def serve(self, key: str, content_type: str, disposition: str) -> Response:
        path = anyio.Path(self.root / key)
        if not await path.exists():
            raise api_error(status.HTTP_404_NOT_FOUND, "file_not_found")
        return Response(
            await path.read_bytes(),
            media_type=content_type,
            headers=_file_headers(LOCAL_CACHE, disposition),
        )


def key_json(credentials: str) -> str:
    """The service account key's JSON, given as is or base64-encoded (`base64 -w0
    key.json`: one line without quotes or `$`, safe in the VM's env file)."""
    credentials = credentials.strip()
    if credentials.startswith("{"):
        return credentials
    try:
        return base64.b64decode(credentials, validate=True).decode()
    except (binascii.Error, UnicodeDecodeError) as error:
        raise ValueError("FILES_CREDENTIALS is neither JSON nor base64") from error


class BucketStorage:
    """A private Google Cloud Storage bucket. The app uploads with its service account,
    and lets browsers download through short-lived signed URLs."""

    def __init__(self, bucket: str, credentials: str) -> None:
        info: dict[str, str] = json.loads(key_json(credentials))
        account = service_account.Credentials.from_service_account_info(info)  # pyright: ignore[reportUnknownMemberType]
        client = storage.Client(project=info.get("project_id"), credentials=account)
        self.bucket = client.bucket(bucket)  # pyright: ignore[reportUnknownMemberType]

    async def save(self, key: str, data: bytes, content_type: str) -> None:
        blob = self.bucket.blob(key)  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]

        def upload() -> None:
            blob.upload_from_string(data, content_type=content_type)  # pyright: ignore[reportUnknownMemberType]

        await anyio.to_thread.run_sync(upload)

    def signed_url(self, key: str, content_type: str, disposition: str) -> str:
        """Signed locally with the service account's key; no request to Google."""
        blob = self.bucket.blob(key)  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
        url: str = blob.generate_signed_url(  # pyright: ignore[reportUnknownMemberType]
            version="v4",
            expiration=SIGNED_URL_TTL,
            method="GET",
            response_type=content_type,
            response_disposition=disposition,
        )
        return url

    async def serve(self, key: str, content_type: str, disposition: str) -> Response:
        return RedirectResponse(
            self.signed_url(key, content_type, disposition),
            status_code=status.HTTP_307_TEMPORARY_REDIRECT,
            headers={"Cache-Control": REDIRECT_CACHE},
        )


class NoStorage:
    """Production without a bucket configured: uploads answer 503 instead of failing on
    the container's read-only file system."""

    async def save(self, key: str, data: bytes, content_type: str) -> None:
        raise api_error(status.HTTP_503_SERVICE_UNAVAILABLE, UNAVAILABLE)

    async def serve(self, key: str, content_type: str, disposition: str) -> Response:
        raise api_error(status.HTTP_503_SERVICE_UNAVAILABLE, UNAVAILABLE)


@lru_cache
def get_storage() -> FileStorage:
    """The bucket when FILES_BUCKET is set, else the folder FILES_DIR (by default
    `uploads/` outside production)."""
    settings = get_settings()
    if settings.files_bucket is not None:
        if settings.files_credentials is None:
            raise ValueError("FILES_BUCKET needs FILES_CREDENTIALS")
        return BucketStorage(settings.files_bucket, settings.files_credentials)
    folder = settings.files_dir or (Path("uploads") if settings.env != "production" else None)
    return LocalStorage(folder) if folder is not None else NoStorage()


StorageDep = Annotated[FileStorage, Depends(get_storage)]
