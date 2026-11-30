import uuid

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.projects.service import key_from_name
from kapok.users.models import User

pytestmark = pytest.mark.anyio


async def create_customer(
    client: httpx2.AsyncClient, name: str = "ACME GmbH", rate: int | None = 9500
) -> str:
    response = await client.post(
        "/api/customers", json={"name": name, "default_hourly_rate_cents": rate}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def create_project(
    client: httpx2.AsyncClient,
    customer_id: str,
    name: str = "Website",
    **extra: object,
) -> dict[str, object]:
    response = await client.post(
        "/api/projects", json={"customer_id": customer_id, "name": name, **extra}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_create_and_get(client: httpx2.AsyncClient) -> None:
    customer_id = await create_customer(client)

    created = await create_project(client, customer_id, " Website ")

    assert created["name"] == "Website"
    assert created["key"] == "WEB"  # derived from the name
    assert created["customer"] == {"id": customer_id, "name": "ACME GmbH", "logo_url": None}
    assert created["billable_default"] is True
    assert (await client.get(f"/api/projects/{created['id']}")).json() == created
    assert (await client.get("/api/projects/by-key/web")).json() == created


async def test_rate_falls_back_to_the_customer(client: httpx2.AsyncClient) -> None:
    customer_id = await create_customer(client, rate=9500)

    inherited = await create_project(client, customer_id, "A")
    own = await create_project(client, customer_id, "B", hourly_rate_cents=12000)

    assert inherited["hourly_rate_cents"] is None
    assert inherited["effective_hourly_rate_cents"] == 9500
    assert own["effective_hourly_rate_cents"] == 12000


@pytest.mark.parametrize(
    ("name", "key"),
    [
        ("Website", "WEB"),
        ("Website Relaunch", "WR"),
        ("Müller Shop", "MS"),
        ("Café", "CAF"),
        ("Ärzte-Portal", "AP"),
        ("2026 Kampagne", "KAM"),
        ("SEO & Ads", "SA"),
        ("One Two Three Four Five", "OTTF"),
        ("X", "PRJ"),
        ("123", "PRJ"),
    ],
)
def test_key_from_name(name: str, key: str) -> None:
    assert key_from_name(name) == key


async def test_taken_key_gets_a_number(client: httpx2.AsyncClient) -> None:
    first = await create_customer(client, "First")
    second = await create_customer(client, "Second")

    keys = [
        (await create_project(client, first, "Website"))["key"],
        (await create_project(client, second, "Website"))["key"],
        (await create_project(client, first, "Webshop"))["key"],
    ]

    assert keys == ["WEB", "WEB2", "WEB3"]


async def test_sent_key_is_ignored(client: httpx2.AsyncClient) -> None:
    customer_id = await create_customer(client)

    created = await create_project(client, customer_id, "Website", key="OWN")

    assert created["key"] == "WEB"


async def test_name_is_unique_per_customer(client: httpx2.AsyncClient) -> None:
    first = await create_customer(client, "First")
    second = await create_customer(client, "Second")
    await create_project(client, first, "Website")

    same_customer = await client.post(
        "/api/projects", json={"customer_id": first, "name": "website"}
    )
    other_customer = await client.post(
        "/api/projects", json={"customer_id": second, "name": "Website"}
    )

    assert same_customer.status_code == 409
    assert same_customer.json()["detail"]["code"] == "project_name_taken"
    assert other_customer.status_code == 201


async def test_unknown_customer_returns_404(client: httpx2.AsyncClient) -> None:
    response = await client.post(
        "/api/projects", json={"customer_id": str(uuid.uuid7()), "name": "X"}
    )

    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "customer_not_found"


async def test_new_projects_get_the_least_used_color(client: httpx2.AsyncClient) -> None:
    customer_id = await create_customer(client)

    first = await create_project(client, customer_id, "A")
    chosen = await create_project(client, customer_id, "B", color="mint")
    third = await create_project(client, customer_id, "C")
    archived = await create_project(client, customer_id, "D")
    await client.patch(f"/api/projects/{archived['id']}", json={"archived": True})
    fifth = await create_project(client, customer_id, "E")

    assert first["color"] == "teal"
    assert chosen["color"] == "mint"
    assert third["color"] == "orange"  # teal and mint are taken
    # Archived projects don't count, so blue (D's) is free again.
    assert archived["color"] == "blue"
    assert fifth["color"] == "blue"


async def test_color_can_be_changed_but_not_cleared(client: httpx2.AsyncClient) -> None:
    project = await create_project(client, await create_customer(client))

    changed = await client.patch(f"/api/projects/{project['id']}", json={"color": "berry"})
    kept = await client.patch(f"/api/projects/{project['id']}", json={"color": None})
    invalid = await client.patch(f"/api/projects/{project['id']}", json={"color": "red"})

    assert changed.json()["color"] == "berry"
    assert kept.json()["color"] == "berry"
    assert invalid.status_code == 422


async def test_key_cannot_be_changed(client: httpx2.AsyncClient) -> None:
    customer_id = await create_customer(client)
    created = await create_project(client, customer_id)

    response = await client.patch(
        f"/api/projects/{created['id']}", json={"key": "NEW", "name": "Relaunch"}
    )

    assert response.json()["key"] == "WEB"  # unknown fields are ignored
    assert response.json()["name"] == "Relaunch"


async def test_list_is_sorted_and_filterable(client: httpx2.AsyncClient) -> None:
    beta = await create_customer(client, "beta")
    alpha = await create_customer(client, "Alpha")
    await create_project(client, beta, "Shop")
    await create_project(client, alpha, "website")
    await create_project(client, alpha, "App")

    everything = (await client.get("/api/projects")).json()
    only_beta = (await client.get("/api/projects", params={"customer_id": beta})).json()

    assert [p["key"] for p in everything] == ["APP", "WEB", "SHO"]
    assert [p["key"] for p in only_beta] == ["SHO"]


async def test_archive_hides_from_default_list(client: httpx2.AsyncClient) -> None:
    customer_id = await create_customer(client)
    created = await create_project(client, customer_id)

    archived = await client.patch(f"/api/projects/{created['id']}", json={"archived": True})

    assert archived.json()["archived_at"] is not None
    assert (await client.get("/api/projects")).json() == []
    everything = await client.get("/api/projects", params={"include_archived": True})
    assert len(everything.json()) == 1


async def test_unknown_project_returns_404(client: httpx2.AsyncClient) -> None:
    missing = uuid.uuid7()

    for response in [
        await client.get(f"/api/projects/{missing}"),
        await client.get("/api/projects/by-key/NOPE"),
        await client.patch(f"/api/projects/{missing}", json={"name": "x"}),
    ]:
        assert response.status_code == 404
        assert response.json() == {"detail": {"code": "project_not_found"}}


async def test_owners_are_set_replaced_and_cleared(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    customer_id = await create_customer(client)

    assert (await create_project(client, customer_id, "None"))["owners"] == []
    project = await create_project(
        client, customer_id, owner_ids=[str(user.id), str(anna.id), str(user.id)]
    )
    # Each once, by name.
    shown = (await client.get(f"/api/projects/{project['id']}")).json()
    assert [owner["name"] for owner in shown["owners"]] == ["Anna", "Tester"]
    assert project["owners"] == shown["owners"]
    listed = (await client.get("/api/projects")).json()
    assert next(p for p in listed if p["id"] == project["id"])["owners"] == shown["owners"]

    url = f"/api/projects/{project['id']}"
    response = await client.patch(url, json={"name": "Website neu"})
    assert len(response.json()["owners"]) == 2  # not sent: unchanged
    response = await client.patch(url, json={"owner_ids": [str(anna.id)]})
    assert [owner["name"] for owner in response.json()["owners"]] == ["Anna"]
    response = await client.patch(url, json={"owner_ids": []})
    assert response.json()["owners"] == []


async def test_unknown_or_inactive_owner_is_rejected(
    client: httpx2.AsyncClient, session: AsyncSession
) -> None:
    gone = User(email="gone@example.com", name="Gone", active=False)
    session.add(gone)
    await session.commit()
    customer_id = await create_customer(client)
    project = await create_project(client, customer_id)

    for owner in [uuid.uuid7(), gone.id]:
        response = await client.post(
            "/api/projects",
            json={"customer_id": customer_id, "name": "X", "owner_ids": [str(owner)]},
        )
        assert response.status_code == 422
        assert response.json() == {"detail": {"code": "project_owner_invalid"}}
        response = await client.patch(
            f"/api/projects/{project['id']}", json={"owner_ids": [str(owner)]}
        )
        assert response.json() == {"detail": {"code": "project_owner_invalid"}}


async def test_a_project_from_a_template_has_no_owners(
    client: httpx2.AsyncClient, user: User
) -> None:
    customer_id = await create_customer(client)
    response = await client.post(
        "/api/projects", json={"name": "Vorlage", "is_template": True, "owner_ids": [str(user.id)]}
    )
    template = response.json()
    assert [owner["name"] for owner in template["owners"]] == ["Tester"]

    response = await client.post(
        "/api/projects/from-template",
        json={"template_id": template["id"], "customer_id": customer_id, "name": "Neu"},
    )
    assert response.status_code == 201, response.text
    assert response.json()["owners"] == []
