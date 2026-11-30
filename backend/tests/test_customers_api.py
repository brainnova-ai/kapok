import uuid

import httpx2
import pytest

pytestmark = pytest.mark.anyio


async def create(
    client: httpx2.AsyncClient, name: str, rate: int | None = None
) -> dict[str, object]:
    response = await client.post(
        "/api/customers", json={"name": name, "default_hourly_rate_cents": rate}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_create_and_get(client: httpx2.AsyncClient) -> None:
    created = await create(client, "  ACME GmbH  ", 9500)

    assert created["name"] == "ACME GmbH"  # whitespace stripped
    assert created["default_hourly_rate_cents"] == 9500
    assert created["archived_at"] is None
    assert uuid.UUID(str(created["id"])).version == 7

    response = await client.get(f"/api/customers/{created['id']}")
    assert response.status_code == 200
    assert response.json() == created


async def test_list_is_sorted_by_name_case_insensitively(client: httpx2.AsyncClient) -> None:
    for name in ["beta", "Alpha", "Gamma"]:
        await create(client, name)

    response = await client.get("/api/customers")

    assert [c["name"] for c in response.json()] == ["Alpha", "beta", "Gamma"]


async def test_duplicate_name_is_rejected_case_insensitively(client: httpx2.AsyncClient) -> None:
    await create(client, "ACME")

    response = await client.post("/api/customers", json={"name": "acme"})

    assert response.status_code == 409
    assert response.json() == {"detail": {"code": "customer_name_taken"}}


async def test_rename_to_existing_name_is_rejected(client: httpx2.AsyncClient) -> None:
    await create(client, "ACME")
    other = await create(client, "Other")

    response = await client.patch(f"/api/customers/{other['id']}", json={"name": "Acme"})

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "customer_name_taken"


@pytest.mark.parametrize(
    "payload",
    [
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 201},
        {"name": "ACME", "default_hourly_rate_cents": -1},
    ],
)
async def test_invalid_input_is_rejected(
    client: httpx2.AsyncClient, payload: dict[str, object]
) -> None:
    response = await client.post("/api/customers", json=payload)

    assert response.status_code == 422


async def test_update_changes_only_sent_fields(client: httpx2.AsyncClient) -> None:
    created = await create(client, "ACME", 9500)

    response = await client.patch(f"/api/customers/{created['id']}", json={"name": "ACME AG"})

    assert response.status_code == 200
    assert response.json()["name"] == "ACME AG"
    assert response.json()["default_hourly_rate_cents"] == 9500


async def test_rate_can_be_cleared(client: httpx2.AsyncClient) -> None:
    created = await create(client, "ACME", 9500)

    response = await client.patch(
        f"/api/customers/{created['id']}", json={"default_hourly_rate_cents": None}
    )

    assert response.json()["default_hourly_rate_cents"] is None


async def test_archive_hides_from_default_list(client: httpx2.AsyncClient) -> None:
    created = await create(client, "ACME")

    archived = await client.patch(f"/api/customers/{created['id']}", json={"archived": True})
    assert archived.json()["archived_at"] is not None

    assert (await client.get("/api/customers")).json() == []
    everything = await client.get("/api/customers", params={"include_archived": True})
    assert [c["name"] for c in everything.json()] == ["ACME"]

    restored = await client.patch(f"/api/customers/{created['id']}", json={"archived": False})
    assert restored.json()["archived_at"] is None


async def test_archiving_twice_keeps_the_first_date(client: httpx2.AsyncClient) -> None:
    created = await create(client, "ACME")
    first = await client.patch(f"/api/customers/{created['id']}", json={"archived": True})

    second = await client.patch(f"/api/customers/{created['id']}", json={"archived": True})

    assert second.json()["archived_at"] == first.json()["archived_at"]


async def test_unknown_customer_returns_404(client: httpx2.AsyncClient) -> None:
    missing = uuid.uuid7()

    for response in [
        await client.get(f"/api/customers/{missing}"),
        await client.patch(f"/api/customers/{missing}", json={"name": "x"}),
    ]:
        assert response.status_code == 404
        assert response.json() == {"detail": {"code": "customer_not_found"}}
