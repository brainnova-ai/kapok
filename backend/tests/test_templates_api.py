from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.projects import service as projects_service
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
async def customer(client: httpx2.AsyncClient) -> Json:
    return await post(client, "/api/customers", name="ACME")


@pytest.fixture
async def onboarding(client: httpx2.AsyncClient, user: User) -> Json:
    """A template: Kickoff (day 0, with two subtasks), Zugänge (no dates), Abnahme (day 14)."""
    template = await post(client, "/api/projects", name="Kunden-Onboarding", is_template=True)
    task = {"project_id": template["id"]}
    kickoff = await post(
        client,
        "/api/tasks",
        **task,
        title="Kickoff",
        description_md="- Agenda schicken",
        estimate_minutes=120,
        start_date="2026-01-05",
        due_date="2026-01-06",
        assignee_ids=[str(user.id)],
    )
    await post(client, "/api/tasks", **task, parent_id=kickoff["id"], title="Agenda")
    await post(
        client, "/api/tasks", **task, parent_id=kickoff["id"], title="Protokoll", billable=False
    )
    await post(client, "/api/tasks", **task, title="Zugänge einrichten")
    await post(client, "/api/tasks", **task, title="Abnahme", due_date="2026-01-19")
    old = await post(client, "/api/tasks", **task, title="Alt")
    await client.patch(f"/api/tasks/{old['id']}", json={"archived": True})
    return template


async def project_tasks(client: httpx2.AsyncClient, project: Json, **params: Any) -> list[Json]:
    response = await client.get("/api/tasks", params={"project_id": project["id"], **params})
    return response.json()


async def test_templates_have_no_customer_and_stay_out_of_lists(
    client: httpx2.AsyncClient, customer: Json, onboarding: Json
) -> None:
    assert onboarding["is_template"] is True
    assert onboarding["customer"] is None
    response = await client.post("/api/projects", json={"name": "Ohne Kunde"})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "project_customer_required"
    # Templates aren't billed: customer, rate and budget are ignored, as on create.
    response = await client.patch(
        f"/api/projects/{onboarding['id']}",
        json={"customer_id": customer["id"], "hourly_rate_cents": 9500, "budget_minutes": 600},
    )
    assert response.status_code == 200, response.text
    template = response.json()
    assert (template["customer"], template["hourly_rate_cents"], template["budget_minutes"]) == (
        None,
        None,
        None,
    )
    # Template names are unique among templates (case-insensitive).
    response = await client.post(
        "/api/projects", json={"name": "kunden-onboarding", "is_template": True}
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "template_name_taken"
    relaunch = await post(client, "/api/projects", name="Relaunch", is_template=True)
    response = await client.patch(
        f"/api/projects/{relaunch['id']}", json={"name": "Kunden-Onboarding"}
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "template_name_taken"

    await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    projects = (await client.get("/api/projects")).json()
    assert [p["name"] for p in projects] == ["Website"]
    templates = (await client.get("/api/projects", params={"templates": True})).json()
    assert [p["name"] for p in templates] == ["Kunden-Onboarding", "Relaunch"]

    # Lists across projects (My Work, the timer's picker) leave the template's tasks out.
    assert (await client.get("/api/tasks")).json() == []
    template_tasks = (
        await client.get("/api/tasks", params={"templates": True, "top_level_only": True})
    ).json()
    assert [t["title"] for t in template_tasks] == ["Kickoff", "Zugänge einrichten", "Abnahme"]
    assert len(await project_tasks(client, onboarding)) == 5  # its own list shows them


async def test_no_time_on_templates(client: httpx2.AsyncClient, onboarding: Json) -> None:
    [task, *_] = await project_tasks(client, onboarding, top_level_only=True)
    response = await client.post(
        "/api/time-entries",
        json={"task_id": task["id"], "work_date": "2026-10-09", "duration_minutes": 30},
    )
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "time_entry_task_template"
    response = await client.post("/api/time-entries/timer", json={"task_id": task["id"]})
    assert response.status_code == 422


async def test_a_project_from_a_template(
    client: httpx2.AsyncClient, customer: Json, onboarding: Json
) -> None:
    project = await post(
        client,
        "/api/projects/from-template",
        template_id=onboarding["id"],
        customer_id=customer["id"],
        name="Onboarding Muster GmbH",
        start_date="2026-11-02",
    )
    assert (project["is_template"], project["customer"]["id"]) == (False, customer["id"])
    tasks = await project_tasks(client, project)
    by_title = {task["title"]: task for task in tasks}
    # Copied without the archived task; subtasks under their new parent.
    assert sorted(by_title) == ["Abnahme", "Agenda", "Kickoff", "Protokoll", "Zugänge einrichten"]
    kickoff = by_title["Kickoff"]
    assert by_title["Agenda"]["parent"]["id"] == kickoff["id"]
    assert kickoff["subtask_count"] == 2
    assert (kickoff["description_md"], kickoff["estimate_minutes"]) == ("- Agenda schicken", 120)
    assert by_title["Protokoll"]["billable"] is False
    assert kickoff["assignees"] == []  # people differ per customer
    assert {task["status"] for task in tasks} == {"not_started"}
    # Dates keep their distance from the earliest one (5 Jan → 2 Nov).
    assert (kickoff["start_date"], kickoff["due_date"]) == ("2026-11-02", "2026-11-03")
    assert by_title["Abnahme"]["due_date"] == "2026-11-16"
    assert by_title["Zugänge einrichten"]["due_date"] is None
    top = await project_tasks(client, project, top_level_only=True)
    assert [t["title"] for t in top] == ["Kickoff", "Zugänge einrichten", "Abnahme"]

    # Without a start date, the copies have no dates.
    plain = await post(
        client,
        "/api/projects/from-template",
        template_id=onboarding["id"],
        customer_id=customer["id"],
        name="Onboarding Beispiel AG",
    )
    dated = [t for t in await project_tasks(client, plain) if t["start_date"] or t["due_date"]]
    assert dated == []

    # Only a template can be the source.
    response = await client.post(
        "/api/projects/from-template",
        json={"template_id": project["id"], "customer_id": customer["id"], "name": "X"},
    )
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "template_invalid"


async def test_a_failed_copy_leaves_no_project(
    client: httpx2.AsyncClient, session: AsyncSession, customer: Json, onboarding: Json
) -> None:
    # Abnahme is due 14 days after the start: past 2099 (task dates end there), and past the
    # last date there is.
    for start in ("2099-12-20", "9999-12-20"):
        response = await client.post(
            "/api/projects/from-template",
            json={
                "template_id": onboarding["id"],
                "customer_id": customer["id"],
                "name": "Zu spät",
                "start_date": start,
            },
        )
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "template_dates_invalid"
    await session.rollback()  # as a request's own session does when it closes
    assert (await client.get("/api/projects")).json() == []


async def test_a_key_taken_meanwhile_is_retried(
    client: httpx2.AsyncClient, customer: Json, onboarding: Json, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Someone creates a project with the same key between choosing it and inserting it:
    the next key is taken, and the tasks are still copied."""
    free_key = projects_service.free_key
    keys: list[str] = []

    async def outdated_free_key(session: AsyncSession, base: str) -> str:
        keys.append(onboarding["key"] if not keys else await free_key(session, base))
        return keys[-1]

    monkeypatch.setattr(projects_service, "free_key", outdated_free_key)
    project = await post(
        client,
        "/api/projects/from-template",
        template_id=onboarding["id"],
        customer_id=customer["id"],
        name="Onboarding Muster GmbH",
    )
    assert keys == [onboarding["key"], project["key"]]
    assert len(await project_tasks(client, project)) == 5


async def test_archived_templates_arent_used(
    client: httpx2.AsyncClient, customer: Json, onboarding: Json
) -> None:
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    task = await post(client, "/api/tasks", project_id=project["id"], title="Erste")
    kickoff, _, _ = await project_tasks(client, onboarding, top_level_only=True)
    await client.patch(f"/api/projects/{onboarding['id']}", json={"archived": True})

    assert (await client.get("/api/tasks", params={"templates": True})).json() == []
    for url, body in (
        (
            "/api/projects/from-template",
            {"template_id": onboarding["id"], "customer_id": customer["id"], "name": "X"},
        ),
        (
            "/api/tasks/from-template",
            {"template_id": onboarding["id"], "project_id": project["id"]},
        ),
        (
            "/api/tasks/from-template",
            {"template_task_id": kickoff["id"], "project_id": project["id"]},
        ),
        (f"/api/tasks/{task['id']}/save-as-template", {"template_id": onboarding["id"]}),
    ):
        response = await client.post(url, json=body)
        assert response.status_code == 422, (url, body)
        assert response.json()["detail"]["code"] == "template_invalid"


async def test_an_empty_template(client: httpx2.AsyncClient, customer: Json) -> None:
    template = await post(client, "/api/projects", name="Leer", is_template=True)
    project = await post(
        client,
        "/api/projects/from-template",
        template_id=template["id"],
        customer_id=customer["id"],
        name="Neu",
    )
    assert await project_tasks(client, project) == []
    response = await client.post(
        "/api/tasks/from-template",
        json={"template_id": template["id"], "project_id": project["id"]},
    )
    assert response.status_code == 201, response.text
    assert response.json() == []


async def test_a_task_from_a_template(
    client: httpx2.AsyncClient, customer: Json, onboarding: Json
) -> None:
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    await post(client, "/api/tasks", project_id=project["id"], title="Erste")
    kickoff, _, _ = await project_tasks(client, onboarding, top_level_only=True)

    response = await client.post(
        "/api/tasks/from-template",
        json={
            "template_task_id": kickoff["id"],
            "project_id": project["id"],
            "start_date": "2026-11-10",
        },
    )
    assert response.status_code == 201, response.text
    [task] = response.json()
    assert (task["title"], task["subtask_count"]) == ("Kickoff", 2)
    assert (task["start_date"], task["due_date"]) == ("2026-11-10", "2026-11-11")
    top = await project_tasks(client, project, top_level_only=True)
    assert [t["title"] for t in top] == ["Erste", "Kickoff"]  # at the end

    [subtask] = [t for t in await project_tasks(client, onboarding) if t["title"] == "Agenda"]
    for body in (
        {"template_task_id": project["id"], "project_id": project["id"]},  # not a task
        {"template_task_id": top[0]["id"], "project_id": project["id"]},  # not a template's
        {"template_task_id": subtask["id"], "project_id": project["id"]},  # a subtask
        {"template_task_id": kickoff["id"], "project_id": onboarding["id"]},  # into a template
        {"project_id": project["id"]},  # neither a task nor a template
        {  # both
            "template_task_id": kickoff["id"],
            "template_id": onboarding["id"],
            "project_id": project["id"],
        },
        {"template_id": project["id"], "project_id": project["id"]},  # not a template
    ):
        response = await client.post("/api/tasks/from-template", json=body)
        assert response.status_code == 422, body
        assert response.json()["detail"]["code"] == "template_invalid"


async def test_a_whole_template_into_a_project(
    client: httpx2.AsyncClient, customer: Json, onboarding: Json
) -> None:
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    await post(client, "/api/tasks", project_id=project["id"], title="Erste")
    response = await client.post(
        "/api/tasks/from-template",
        json={"template_id": onboarding["id"], "project_id": project["id"]},
    )
    assert response.status_code == 201, response.text
    assert [t["title"] for t in response.json()] == ["Kickoff", "Zugänge einrichten", "Abnahme"]
    top = await project_tasks(client, project, top_level_only=True)
    assert [t["title"] for t in top] == ["Erste", "Kickoff", "Zugänge einrichten", "Abnahme"]
    assert len(await project_tasks(client, project)) == 6  # with Kickoff's two subtasks


async def test_saving_a_project_and_a_task_as_templates(
    client: httpx2.AsyncClient, customer: Json, onboarding: Json, user: User
) -> None:
    project = await post(
        client,
        "/api/projects/from-template",
        template_id=onboarding["id"],
        customer_id=customer["id"],
        name="Onboarding Muster GmbH",
        start_date="2026-11-02",
    )
    template = await post(
        client, f"/api/projects/{project['id']}/save-as-template", name="Onboarding v2"
    )
    assert (template["is_template"], template["customer"]) == (True, None)
    copies = await project_tasks(client, template)
    assert len(copies) == 5
    # Dates stay as they were in the project.
    kickoff = next(t for t in copies if t["title"] == "Kickoff")
    assert (kickoff["start_date"], kickoff["due_date"]) == ("2026-11-02", "2026-11-03")
    response = await client.post(
        f"/api/projects/{template['id']}/save-as-template", json={"name": "Again"}
    )
    assert response.status_code == 422  # a template isn't saved as one

    [first, *_] = await project_tasks(client, project, top_level_only=True)
    await client.patch(f"/api/tasks/{first['id']}", json={"assignee_ids": [str(user.id)]})
    copy = await post(
        client, f"/api/tasks/{first['id']}/save-as-template", template_id=onboarding["id"]
    )
    assert (copy["project"]["id"], copy["title"], copy["subtask_count"]) == (
        onboarding["id"],
        "Kickoff",
        2,
    )
    assert copy["assignees"] == []
    top = await project_tasks(client, onboarding, top_level_only=True)
    assert top[-1]["id"] == copy["id"]  # at the end

    copy = await post(
        client, f"/api/tasks/{first['id']}/save-as-template", template_name="Nur Kickoff"
    )
    assert copy["project"]["name"] == "Nur Kickoff"
    assert copy["project"]["is_template"] is True

    for body in (
        {"template_id": project["id"]},  # not a template
        {},  # neither
        {"template_id": onboarding["id"], "template_name": "X"},  # both
    ):
        response = await client.post(f"/api/tasks/{first['id']}/save-as-template", json=body)
        assert response.status_code == 422, body
    response = await client.post(
        f"/api/tasks/{copy['id']}/save-as-template", json={"template_id": onboarding["id"]}
    )
    assert response.status_code == 422  # already a template's task


async def test_search_leaves_templates_out(client: httpx2.AsyncClient, onboarding: Json) -> None:
    response = await client.get("/api/search", params={"q": "Kunden-Onboarding"})
    assert response.status_code == 200, response.text
    assert response.json()["projects"] == []
    response = await client.get("/api/search", params={"q": "Kickoff"})
    assert response.json()["tasks"] == []


async def test_template_keys_start_with_v(client: httpx2.AsyncClient, customer: Json) -> None:
    """A template doesn't take the key a project of the same name wants."""
    template = await post(client, "/api/projects", name="Website", is_template=True)
    project = await post(client, "/api/projects", name="Website", customer_id=customer["id"])
    assert (template["key"], project["key"]) == ("VWEB", "WEB")


async def test_closed_tasks_stay_out_of_templates(
    client: httpx2.AsyncClient, customer: Json
) -> None:
    """Closed = finished without doing it, so it's no work to repeat; Done tasks are."""
    project = await post(client, "/api/projects", name="Relaunch", customer_id=customer["id"])
    task = {"project_id": project["id"]}
    done = await post(
        client, "/api/tasks", **task, title="Design", status="done", estimate_minutes=600
    )
    await post(client, "/api/tasks", **task, title="Alte Idee", status="closed")
    await post(
        client, "/api/tasks", **task, parent_id=done["id"], title="Entwurf", estimate_minutes=60
    )
    await post(
        client,
        "/api/tasks",
        **task,
        parent_id=done["id"],
        title="Verworfen",
        status="closed",
        estimate_minutes=120,
    )

    template = await post(
        client, f"/api/projects/{project['id']}/save-as-template", name="Relaunch-Vorlage"
    )
    copies = await project_tasks(client, template)
    assert sorted(t["title"] for t in copies) == ["Design", "Entwurf"]
    assert {t["status"] for t in copies} == {"not_started"}
    # The parent's estimate loses the left-out subtask's share.
    assert {t["title"]: t["estimate_minutes"] for t in copies} == {"Design": 480, "Entwurf": 60}

    # Saving one task: the task as chosen, without its Closed subtasks.
    copy = await post(
        client, f"/api/tasks/{done['id']}/save-as-template", template_name="Nur Design"
    )
    assert (copy["title"], copy["subtask_count"], copy["estimate_minutes"]) == ("Design", 1, 480)


async def test_copies_follow_the_target_projects_billable(
    client: httpx2.AsyncClient, customer: Json
) -> None:
    """Template tasks copied into a billable customer project: "like the project" follows
    that project, an own value stays. (A new project from a template takes the template's
    default, so its copies stay as they were in the template.)"""
    template = await post(
        client, "/api/projects", name="Intern", is_template=True, billable_default=False
    )
    task = {"project_id": template["id"]}
    await post(client, "/api/tasks", **task, title="Erbt")
    await post(client, "/api/tasks", **task, title="Nie abrechenbar", billable=False)
    project = await post(client, "/api/projects", name="Kunde", customer_id=customer["id"])
    response = await client.post(
        "/api/tasks/from-template",
        json={"template_id": template["id"], "project_id": project["id"]},
    )
    assert response.status_code == 201, response.text
    copies = {t["title"]: t for t in response.json()}
    assert (copies["Erbt"]["billable"], copies["Erbt"]["billable_effective"]) == (None, True)
    assert copies["Nie abrechenbar"]["billable_effective"] is False
