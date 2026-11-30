"""GitHub's webhook (github/): links pull requests, branches and commits to the tasks they
name, and moves a task along when a pull request that does it is opened or merged."""

import hashlib
import hmac
import json
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.config import get_settings
from kapok.github.service import keys_in
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
SECRET = "test-secret"
REPO = {"full_name": "acme/website", "html_url": "https://github.com/acme/website"}


@pytest.fixture(autouse=True)
def webhook_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "github_webhook_secret", SECRET)


@pytest.fixture
async def github_user(session: AsyncSession, user: User) -> User:
    """The signed-in test user, known on GitHub as "tester-gh"."""
    user.github_login = "tester-gh"
    await session.commit()
    return user


@pytest.fixture
async def task(client: httpx2.AsyncClient) -> Json:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    project = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    response = await client.post(
        "/api/tasks", json={"project_id": project.json()["id"], "title": "Hero"}
    )
    return response.json()


async def deliver(
    client: httpx2.AsyncClient, event: str, payload: Json, secret: str = SECRET
) -> httpx2.Response:
    body = json.dumps(payload).encode()
    signature = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return await client.post(
        "/api/github/webhook",
        content=body,
        headers={
            "X-GitHub-Event": event,
            "X-Hub-Signature-256": f"sha256={signature}",
            "Content-Type": "application/json",
        },
    )


def pull_request(
    action: str,
    *,
    title: str = "Hero section",
    branch: str = "feat/hero",
    body: str | None = None,
    merged: bool = False,
    state: str = "open",
    sender: str = "tester-gh",
) -> Json:
    return {
        "action": action,
        "repository": REPO,
        "sender": {"login": sender},
        "pull_request": {
            "number": 7,
            "title": title,
            "body": body,
            "html_url": "https://github.com/acme/website/pull/7",
            "state": state,
            "draft": False,
            "merged": merged,
            "head": {"ref": branch},
            "user": {"login": sender},
            "updated_at": "2026-11-17T10:00:00Z",
        },
    }


async def links(client: httpx2.AsyncClient, task: Json) -> list[Json]:
    response = await client.get("/api/github/links", params={"task_id": task["id"]})
    assert response.status_code == 200, response.text
    return response.json()


async def status_of(client: httpx2.AsyncClient, task: Json) -> str:
    return (await client.get(f"/api/tasks/{task['id']}")).json()["status"]


def test_keys_are_found_in_any_case_but_not_inside_words() -> None:
    assert keys_in("feat/int-23-github", "Fix WEB-4 and web-12", None) == {
        ("INT", 23),
        ("WEB", 4),
        ("WEB", 12),
    }
    # Not when glued to more letters or digits; other text around them is fine.
    assert keys_in("WEB-1234567", "WEB-", "web12", "1WEB-2") == set()
    assert keys_in("(WEB-3)", "x_WEB-5") == {("WEB", 3), ("WEB", 5)}


async def test_only_signed_deliveries_count(client: httpx2.AsyncClient, task: Json) -> None:
    payload = pull_request("opened", branch=f"feat/{task['key']}")
    assert (await deliver(client, "pull_request", payload, secret="wrong")).status_code == 401
    assert await links(client, task) == []
    assert (await deliver(client, "ping", {"zen": "Keep it simple."})).status_code == 204


async def test_without_a_secret_the_webhook_is_off(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "github_webhook_secret", None)
    response = await deliver(client, "ping", {})
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "github_not_set_up"


async def test_a_pull_request_doing_the_task_starts_and_finishes_it(
    client: httpx2.AsyncClient, task: Json, github_user: User
) -> None:
    branch = f"feat/{task['key'].lower()}-hero"
    await deliver(client, "pull_request", pull_request("opened", branch=branch))
    assert await status_of(client, task) == "in_progress"
    [link] = await links(client, task)
    assert link["kind"] == "pull_request"
    assert (link["repo"], link["ref"], link["state"]) == ("acme/website", "7", "open")
    assert link["author"] == "tester-gh"

    merged = pull_request("closed", branch=branch, merged=True, state="closed")
    await deliver(client, "pull_request", merged)
    assert await status_of(client, task) == "done"
    [link] = await links(client, task)
    assert link["state"] == "merged"

    history = (await client.get(f"/api/tasks/{task['id']}/activity")).json()
    statuses = [event for event in history if event["kind"] == "status"]
    assert {event["via"] for event in statuses} == {"github"}
    assert {event["actor"]["id"] for event in statuses} == {str(github_user.id)}


async def test_a_key_in_the_title_counts_like_the_branch(
    client: httpx2.AsyncClient, task: Json, github_user: User
) -> None:
    payload = pull_request("opened", title=f"{task['key']}: hero section")
    await deliver(client, "pull_request", payload)
    assert await status_of(client, task) == "in_progress"


async def test_a_key_only_in_the_description_just_links(
    client: httpx2.AsyncClient, task: Json, github_user: User
) -> None:
    payload = pull_request("closed", body=f"See {task['key']}.", merged=True, state="closed")
    await deliver(client, "pull_request", payload)
    assert await status_of(client, task) == "not_started"
    assert [link["state"] for link in await links(client, task)] == ["merged"]


async def test_someone_unknown_on_github_only_links(
    client: httpx2.AsyncClient, task: Json, github_user: User
) -> None:
    payload = pull_request("opened", branch=f"feat/{task['key']}", sender="stranger")
    await deliver(client, "pull_request", payload)
    assert await status_of(client, task) == "not_started"
    assert len(await links(client, task)) == 1


async def test_a_push_links_its_branch_and_the_commits_naming_the_task(
    client: httpx2.AsyncClient, task: Json
) -> None:
    key = task["key"]
    push = {
        "ref": f"refs/heads/feat/{key}",
        "repository": REPO,
        "sender": {"login": "tester-gh"},
        "commits": [
            {
                "id": "a1b2c3",
                "message": f"feat: hero image\n\nFor {key}.",
                "url": "https://github.com/acme/website/commit/a1b2c3",
                "timestamp": "2026-11-17T09:00:00+01:00",
                "author": {"name": "Tester", "username": "tester-gh"},
            },
            {
                "id": "d4e5f6",
                "message": "chore: typo",
                "url": "https://github.com/acme/website/commit/d4e5f6",
                "timestamp": "2026-11-17T09:05:00+01:00",
                "author": {"name": "Tester"},
            },
        ],
    }
    await deliver(client, "push", push)
    await deliver(client, "push", {**push, "ref": f"refs/tags/{key}"})  # tags don't count

    found = await links(client, task)
    assert [(link["kind"], link["ref"]) for link in found] == [
        ("branch", f"feat/{key}"),
        ("commit", "a1b2c3"),
    ]
    assert found[0]["url"] == f"https://github.com/acme/website/tree/feat/{key}"
    assert found[1]["title"] == "feat: hero image"

    await deliver(client, "push", {**push, "deleted": True, "commits": []})
    branch = (await links(client, task))[0]
    assert branch["state"] == "deleted"
    assert await status_of(client, task) == "not_started"  # pushes don't change it


async def test_your_github_name(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    response = await client.patch("/api/users/me", json={"github_login": " Tester-GH "})
    assert response.json()["github_login"] == "tester-gh"
    response = await client.patch("/api/users/me", json={"github_login": "-bad-"})
    assert response.status_code == 422

    other = User(email="ben@example.com", name="Ben", github_login="ben-gh")
    session.add(other)
    await session.commit()
    response = await client.patch("/api/users/me", json={"github_login": "Ben-GH"})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "users_github_login_taken"

    response = await client.patch("/api/users/me", json={"github_login": None})
    assert response.json()["github_login"] is None
