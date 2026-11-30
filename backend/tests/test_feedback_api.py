import httpx2
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.customers.models import Customer
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.users.models import User

pytestmark = pytest.mark.anyio


def feedback(**overrides: object) -> dict[str, object]:
    return {
        "kind": "bug",
        "title": "Fehler: Summe stimmt nicht",
        "description_md": "Die Wochensumme zeigt 0 h.",
        "page_path": "/timesheet?week=2026-W45",
        "element_key": "timesheet.week",
        "element_label": "Wochenansicht",
        **overrides,
    }


async def test_feedback_becomes_a_task_in_its_own_project(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    response = await client.post("/api/feedback", json=feedback())

    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["kind"], body["page_path"], body["element_label"]) == (
        "bug",
        "/timesheet?week=2026-W45",
        "Wochenansicht",
    )
    assert body["created_by"]["id"] == str(user.id)
    assert body["task"]["title"] == "Fehler: Summe stimmt nicht"
    assert body["task"]["status"] == "not_started"

    task = await session.scalar(select(Task).where(Task.title == "Fehler: Summe stimmt nicht"))
    assert task is not None
    assert task.description_md == "Die Wochensumme zeigt 0 h."
    project = await session.get(Project, task.project_id)
    assert project is not None
    assert project.name == "kapok Feedback"
    assert project.billable_default is False
    customer = await session.get(Customer, project.customer_id)
    assert customer is not None
    assert customer.name == "kapok"
    assert body["task"]["key"] == f"{project.key}-1"


async def test_later_feedback_reuses_the_project_and_the_teams_customer(
    client: httpx2.AsyncClient, session: AsyncSession
) -> None:
    # The customer exists already (written differently).
    session.add(Customer(name="KAPOK"))
    await session.commit()

    for title in ("Erstes", "Zweites"):
        response = await client.post("/api/feedback", json=feedback(title=title))
        assert response.status_code == 201, response.text

    projects = await session.scalar(
        select(func.count()).select_from(Project).where(Project.name == "kapok Feedback")
    )
    customers = await session.scalar(select(func.count()).select_from(Customer))
    assert (projects, customers) == (1, 1)


async def test_feedback_finds_its_project_under_any_customer(
    client: httpx2.AsyncClient, session: AsyncSession
) -> None:
    # Under the team's own customer: found by its name, nothing new is created.
    own = (await client.post("/api/customers", json={"name": "Acme"})).json()
    project = (
        await client.post(
            "/api/projects", json={"customer_id": own["id"], "name": "kapok feedback"}
        )
    ).json()

    response = await client.post("/api/feedback", json=feedback())

    assert response.status_code == 201, response.text
    assert response.json()["task"]["key"] == f"{project['key']}-1"
    customers = await session.scalar(select(func.count()).select_from(Customer))
    assert customers == 1


async def test_general_feedback_has_no_area(client: httpx2.AsyncClient) -> None:
    response = await client.post(
        "/api/feedback", json=feedback(kind="praise", element_key=None, element_label=" ")
    )

    assert response.status_code == 201, response.text
    assert (response.json()["element_key"], response.json()["element_label"]) == (None, None)


async def test_list_shows_newest_first_with_the_tasks_state(client: httpx2.AsyncClient) -> None:
    first = (await client.post("/api/feedback", json=feedback(title="Alt"))).json()
    await client.post("/api/feedback", json=feedback(title="Neu", kind="question"))
    await client.patch(f"/api/tasks/{first['task']['id']}", json={"status": "done"})

    response = await client.get("/api/feedback")

    assert [(f["task"]["title"], f["kind"], f["task"]["status"]) for f in response.json()] == [
        ("Neu", "question", "not_started"),
        ("Alt", "bug", "done"),
    ]


@pytest.mark.parametrize(
    "change",
    [{"kind": "rant"}, {"title": " "}, {"page_path": ""}, {"element_label": "x" * 201}],
)
async def test_invalid_feedback_creates_nothing(
    client: httpx2.AsyncClient, session: AsyncSession, change: dict[str, object]
) -> None:
    response = await client.post("/api/feedback", json=feedback(**change))

    assert response.status_code == 422
    assert await session.scalar(select(func.count()).select_from(Task)) == 0
