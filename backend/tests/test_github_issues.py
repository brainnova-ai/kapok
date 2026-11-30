"""GitHub issues → tasks (github/issues.py): an issue in a repository a project lists
becomes a task there; closing and reopening it moves the task along."""

import hashlib
import hmac
import json
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.config import get_settings
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
SECRET = "test-secret"


@pytest.fixture(autouse=True)
def webhook_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "github_webhook_secret", SECRET)


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna", github_login="anna-gh")
    session.add(anna)
    await session.commit()
    return anna


@pytest.fixture
async def project(client: httpx2.AsyncClient, user: User) -> Json:
    """Website, with the tester as its owner, taking issues from acme/website."""
    customer = await client.post("/api/customers", json={"name": "ACME"})
    response = await client.post(
        "/api/projects",
        json={
            "customer_id": customer.json()["id"],
            "name": "Website",
            "owner_ids": [str(user.id)],
            "github_repos": ["ACME/Website "],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


async def deliver(client: httpx2.AsyncClient, event: str, payload: Json) -> None:
    body = json.dumps(payload).encode()
    signature = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    response = await client.post(
        "/api/github/webhook",
        content=body,
        headers={"X-GitHub-Event": event, "X-Hub-Signature-256": f"sha256={signature}"},
    )
    assert response.status_code == 204, response.text


def issue(
    action: str,
    *,
    number: int = 12,
    repo: str = "acme/Website",
    author: str = "anna-gh",
    sender: str = "anna-gh",
    state: str = "open",
    state_reason: str | None = None,
    title: str = "Kontaktformular sendet nicht",
    body: str | None = "Beim Absenden kommt ein **Fehler**.",
) -> Json:
    return {
        "action": action,
        "repository": {"full_name": repo, "html_url": f"https://github.com/{repo}"},
        "sender": {"login": sender},
        "issue": {
            "number": number,
            "title": title,
            "body": body,
            "html_url": f"https://github.com/{repo}/issues/{number}",
            "state": state,
            "state_reason": state_reason,
            "user": {"login": author},
            "updated_at": "2026-11-18T09:00:00Z",
        },
    }


async def project_tasks(client: httpx2.AsyncClient, project: Json) -> list[Json]:
    response = await client.get("/api/tasks", params={"project_id": project["id"]})
    return [task for task in response.json() if not task.get("jour_fixe")]


async def test_an_issue_becomes_a_task_once(
    client: httpx2.AsyncClient, project: Json, anna: User
) -> None:
    assert project["github_repos"] == ["acme/website"]
    await deliver(client, "issues", issue("opened"))
    await deliver(client, "issues", issue("opened"))  # delivered again
    [task] = await project_tasks(client, project)
    assert task["title"] == "Kontaktformular sendet nicht"
    assert task["status"] == "not_started"
    detail = (await client.get(f"/api/tasks/{task['id']}")).json()
    assert detail["description_md"] == (
        "Beim Absenden kommt ein **Fehler**.\n\n---\n\n"
        "GitHub-Issue: [acme/Website#12](https://github.com/acme/Website/issues/12)"
    )
    history = (await client.get(f"/api/tasks/{task['id']}/activity")).json()
    assert [(e["kind"], e["actor"]["name"], e["via"]) for e in history] == [
        ("created", "Anna", "github")
    ]
    [link] = (await client.get("/api/github/links", params={"task_id": task["id"]})).json()
    assert (link["kind"], link["repo"], link["ref"]) == ("issue", "acme/Website", "12")
    assert link["state"] == "open"


async def test_closing_and_reopening_the_issue_moves_the_task(
    client: httpx2.AsyncClient, project: Json, anna: User
) -> None:
    await deliver(client, "issues", issue("opened"))
    [task] = await project_tasks(client, project)
    url = f"/api/tasks/{task['id']}"

    await deliver(client, "issues", issue("closed", state="closed", state_reason="completed"))
    assert (await client.get(url)).json()["status"] == "done"
    await deliver(client, "issues", issue("reopened"))
    assert (await client.get(url)).json()["status"] == "not_started"

    await client.post(
        "/api/time-entries",
        json={"task_id": task["id"], "work_date": "2026-11-18", "duration_minutes": 30},
    )
    await deliver(client, "issues", issue("closed", state="closed", state_reason="not_planned"))
    assert (await client.get(url)).json()["status"] == "closed"
    await deliver(client, "issues", issue("reopened"))
    assert (await client.get(url)).json()["status"] == "in_progress"  # time is on it


async def test_someone_unknown_opens_it_in_the_owners_name(
    client: httpx2.AsyncClient, project: Json, user: User
) -> None:
    await deliver(client, "issues", issue("opened", author="customer-x", sender="customer-x"))
    [task] = await project_tasks(client, project)
    history = (await client.get(f"/api/tasks/{task['id']}/activity")).json()
    assert history[0]["actor"]["id"] == str(user.id)


async def test_issues_of_other_repositories_and_projects_without_owners_are_left(
    client: httpx2.AsyncClient, project: Json
) -> None:
    await deliver(client, "issues", issue("opened", repo="acme/other"))
    assert await project_tasks(client, project) == []
    # Nobody to make it in whose name: no owner, author unknown.
    await client.patch(f"/api/projects/{project['id']}", json={"owner_ids": []})
    await deliver(client, "issues", issue("opened", author="customer-x"))
    assert await project_tasks(client, project) == []


async def test_a_repository_belongs_to_one_project(
    client: httpx2.AsyncClient, project: Json
) -> None:
    other = await client.post(
        "/api/projects",
        json={
            "customer_id": project["customer"]["id"],
            "name": "App",
            "github_repos": ["acme/website"],
        },
    )
    assert other.status_code == 409
    assert other.json()["detail"]["code"] == "project_github_repo_taken"

    response = await client.patch(
        f"/api/projects/{project['id']}", json={"github_repos": ["acme/website", "acme/app"]}
    )
    assert response.json()["github_repos"] == ["acme/app", "acme/website"]
    bad = await client.patch(f"/api/projects/{project['id']}", json={"github_repos": ["nope"]})
    assert bad.status_code == 422
