import uuid
from datetime import date
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.allocations import service
from kapok.allocations.models import Allocation
from kapok.allocations.service import AllocationRow
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def patch(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.patch(url, json=body)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    return anna


@pytest.fixture
async def customer(client: httpx2.AsyncClient) -> Json:
    return await post(client, "/api/customers", name="ACME")


@pytest.fixture
async def project(client: httpx2.AsyncClient, customer: Json) -> Json:
    return await post(client, "/api/projects", customer_id=customer["id"], name="Relaunch")


def reservation(project: Json, **fields: object) -> dict[str, object]:
    """Two days a week in the first quarter, unless `fields` say otherwise."""
    return {
        "project_id": project["id"],
        "minutes_per_week": 16 * 60,
        "starts_on": "2027-01-04",
        "ends_on": "2027-03-26",
        **fields,
    }


async def listed(client: httpx2.AsyncClient, project: Json) -> list[Json]:
    response = await client.get("/api/allocations", params={"project_id": project["id"]})
    assert response.status_code == 200, response.text
    return response.json()


async def test_create_list_and_change(
    client: httpx2.AsyncClient, project: Json, anna: User
) -> None:
    later = await post(
        client,
        "/api/allocations",
        **reservation(project, starts_on="2027-04-05", ends_on="2027-06-25"),
    )
    first = await post(
        client,
        "/api/allocations",
        **reservation(project, user_id=str(anna.id), note="  Relaunch Q1  "),
    )
    assert first["user"] == {"id": str(anna.id), "name": "Anna", "avatar_url": None}
    assert first["project"]["key"] == project["key"]
    assert (first["minutes_per_week"], first["note"]) == (960, "Relaunch Q1")
    assert later["user"] is None  # someone, not decided yet who

    # Earliest first.
    assert [a["id"] for a in await listed(client, project)] == [first["id"], later["id"]]

    # Only what is sent changes; `user_id: null` hands it back to "someone".
    changed = await patch(
        client, f"/api/allocations/{first['id']}", minutes_per_week=8 * 60, user_id=None
    )
    assert (changed["minutes_per_week"], changed["user"]) == (480, None)
    assert (changed["starts_on"], changed["ends_on"], changed["note"]) == (
        "2027-01-04",
        "2027-03-26",
        "Relaunch Q1",
    )
    assigned = await patch(client, f"/api/allocations/{later['id']}", user_id=str(anna.id))
    assert assigned["user"]["id"] == str(anna.id)


async def test_archived_ones_are_not_listed_until_restored(
    client: httpx2.AsyncClient, project: Json
) -> None:
    allocation = await post(client, "/api/allocations", **reservation(project))
    archived = await patch(client, f"/api/allocations/{allocation['id']}", archived=True)
    assert archived["archived_at"] is not None
    assert await listed(client, project) == []

    restored = await patch(client, f"/api/allocations/{allocation['id']}", archived=False)
    assert restored["archived_at"] is None
    assert [a["id"] for a in await listed(client, project)] == [allocation["id"]]


async def test_lists_only_the_projects_own(
    client: httpx2.AsyncClient, customer: Json, project: Json
) -> None:
    other = await post(client, "/api/projects", customer_id=customer["id"], name="Wartung")
    await post(client, "/api/allocations", **reservation(other))
    assert await listed(client, project) == []
    assert len(await listed(client, other)) == 1


@pytest.mark.parametrize("minutes", [0, -60, 7 * 24 * 60 + 1])
async def test_minutes_per_week_are_positive_and_at_most_a_week(
    client: httpx2.AsyncClient, project: Json, minutes: int
) -> None:
    response = await client.post(
        "/api/allocations", json=reservation(project, minutes_per_week=minutes)
    )
    assert response.status_code == 422
    allocation = await post(client, "/api/allocations", **reservation(project))
    response = await client.patch(
        f"/api/allocations/{allocation['id']}", json={"minutes_per_week": minutes}
    )
    assert response.status_code == 422


async def test_the_end_is_not_before_the_start(client: httpx2.AsyncClient, project: Json) -> None:
    response = await client.post(
        "/api/allocations", json=reservation(project, starts_on="2027-02-01", ends_on="2027-01-31")
    )
    assert (response.status_code, response.json()["detail"]["code"]) == (
        422,
        "allocation_dates_invalid",
    )
    # A single day is fine.
    allocation = await post(
        client,
        "/api/allocations",
        **reservation(project, starts_on="2027-02-01", ends_on="2027-02-01"),
    )
    # Changing one end is checked against the other one stored.
    response = await client.patch(
        f"/api/allocations/{allocation['id']}", json={"starts_on": "2027-02-02"}
    )
    assert (response.status_code, response.json()["detail"]["code"]) == (
        422,
        "allocation_dates_invalid",
    )
    unchanged = await listed(client, project)
    assert unchanged[0]["starts_on"] == "2027-02-01"


async def test_the_person_is_active(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User
) -> None:
    anna.active = False
    await session.commit()
    for user_id in (uuid.uuid7(), anna.id):  # unknown, left
        response = await client.post(
            "/api/allocations", json=reservation(project, user_id=str(user_id))
        )
        assert (response.status_code, response.json()["detail"]["code"]) == (
            422,
            "allocation_user_invalid",
        )


async def test_someone_who_left_stays_on_their_reservations(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User, user: User
) -> None:
    allocation = await post(
        client, "/api/allocations", **reservation(project, user_id=str(anna.id))
    )
    anna.active = False
    await session.commit()

    # Sending the same person along with other changes is fine (the form sends everything).
    changed = await patch(
        client, f"/api/allocations/{allocation['id']}", user_id=str(anna.id), note="Bis März"
    )
    assert (changed["user"]["id"], changed["note"]) == (str(anna.id), "Bis März")
    # Handing it to someone who has left isn't.
    other = await post(client, "/api/allocations", **reservation(project, user_id=str(user.id)))
    response = await client.patch(f"/api/allocations/{other['id']}", json={"user_id": str(anna.id)})
    assert response.json()["detail"]["code"] == "allocation_user_invalid"


async def test_the_project_counts_in_the_planning(
    client: httpx2.AsyncClient, customer: Json
) -> None:
    response = await client.post("/api/allocations", json=reservation({"id": str(uuid.uuid7())}))
    assert (response.status_code, response.json()["detail"]["code"]) == (
        404,
        "project_not_found",
    )

    template = await post(client, "/api/projects", name="Onboarding", is_template=True)
    archived = await post(client, "/api/projects", customer_id=customer["id"], name="Alt")
    await patch(client, f"/api/projects/{archived['id']}", archived=True)
    for project in (template, archived):
        response = await client.post("/api/allocations", json=reservation(project))
        assert (response.status_code, response.json()["detail"]["code"]) == (
            422,
            "allocation_project_invalid",
        )


async def test_restoring_checks_the_project_again(
    client: httpx2.AsyncClient, project: Json
) -> None:
    allocation = await post(client, "/api/allocations", **reservation(project))
    await patch(client, f"/api/allocations/{allocation['id']}", archived=True)
    await patch(client, f"/api/projects/{project['id']}", archived=True)

    response = await client.patch(f"/api/allocations/{allocation['id']}", json={"archived": False})
    assert (response.status_code, response.json()["detail"]["code"]) == (
        422,
        "allocation_project_invalid",
    )
    assert await listed(client, project) == []
    # Other changes still go through.
    changed = await patch(client, f"/api/allocations/{allocation['id']}", note="Pausiert")
    assert changed["note"] == "Pausiert"


async def test_an_unknown_reservation(client: httpx2.AsyncClient) -> None:
    response = await client.patch(f"/api/allocations/{uuid.uuid7()}", json={"note": "x"})
    assert (response.status_code, response.json()["detail"]["code"]) == (
        404,
        "allocation_not_found",
    )


async def test_the_planning_reads_the_reservations_in_a_range(
    client: httpx2.AsyncClient,
    session: AsyncSession,
    customer: Json,
    project: Json,
    anna: User,
) -> None:
    other = await post(client, "/api/projects", customer_id=customer["id"], name="Wartung")

    def add(project: Json, starts_on: str, ends_on: str, **fields: object) -> Any:
        return post(
            client,
            "/api/allocations",
            **reservation(project, starts_on=starts_on, ends_on=ends_on, **fields),
        )

    await add(project, "2027-01-04", "2027-01-31", user_id=str(anna.id))
    await add(project, "2026-12-01", "2027-01-03")  # ends the day before the range
    await add(other, "2027-02-28", "2027-04-30", minutes_per_week=300)
    await add(other, "2027-03-01", "2027-03-31")  # starts the day after
    deleted = await add(project, "2027-02-01", "2027-02-28")
    await patch(client, f"/api/allocations/{deleted['id']}", archived=True)
    # Reservations of a project archived later don't count, until it's restored.
    shelved = await post(client, "/api/projects", customer_id=customer["id"], name="Später")
    await add(shelved, "2027-01-01", "2027-12-31")
    await patch(client, f"/api/projects/{shelved['id']}", archived=True)
    # Templates get none through the API; one that did anyway wouldn't count either.
    template = await post(client, "/api/projects", name="Onboarding", is_template=True)
    session.add(
        Allocation(
            project_id=uuid.UUID(template["id"]),
            minutes_per_week=60,
            starts_on=date(2027, 1, 1),
            ends_on=date(2027, 12, 31),
        )
    )
    await session.commit()

    rows = await service.allocations_between(session, date(2027, 1, 4), date(2027, 2, 28))
    assert rows == [
        AllocationRow(
            project_id=uuid.UUID(project["id"]),
            user_id=anna.id,
            minutes_per_week=960,
            starts_on=date(2027, 1, 4),
            ends_on=date(2027, 1, 31),
        ),
        AllocationRow(
            project_id=uuid.UUID(other["id"]),
            user_id=None,
            minutes_per_week=300,
            starts_on=date(2027, 2, 28),
            ends_on=date(2027, 4, 30),
        ),
    ]

    await patch(client, f"/api/projects/{shelved['id']}", archived=False)
    rows = await service.allocations_between(session, date(2027, 1, 4), date(2027, 2, 28))
    assert uuid.UUID(shelved["id"]) in {row.project_id for row in rows}
