import logging

import httpx2
import pytest

pytestmark = pytest.mark.anyio


def timings(caplog: pytest.LogCaptureFixture) -> list[dict[str, object]]:
    return [
        record.fields  # pyright: ignore[reportAttributeAccessIssue, reportUnknownMemberType]
        for record in caplog.records
        if record.name == "kapok.requests"
    ]


async def test_requests_are_timed_by_route_pattern(
    client: httpx2.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="kapok.requests")

    await client.get("/api/projects", params={"include_archived": True})
    await client.get("/api/projects/0197f000-0000-7000-8000-000000000000")
    await client.get("/api/health")
    await client.get("/api/nowhere")

    logged = timings(caplog)
    assert [(t["method"], t["route"], t["status"]) for t in logged] == [
        ("GET", "/api/projects", 200),
        # The pattern, not the id; no query strings.
        ("GET", "/api/projects/{project_id}", 404),
        # Health checks aren't timed.
        ("GET", "(no route)", 404),
    ]
    assert all(isinstance(t["duration_ms"], int) for t in logged)
