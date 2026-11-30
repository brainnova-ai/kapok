import asyncio
from typing import Any

import psycopg
import pytest
from fastapi import FastAPI
from sqlalchemy import event, insert, make_url, update
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.types import Message as AsgiMessage
from starlette.types import Scope

from kapok.customers.models import Customer
from kapok.events.hub import QUEUE_SIZE, RESYNC, EventHub, Message, listen
from kapok.events.notify import CHANNEL
from kapok.events.router import get_event_hub, get_stream_user
from kapok.users.models import User

pytestmark = pytest.mark.anyio


async def test_hub_delivers_to_every_subscriber() -> None:
    hub = EventHub()
    async with hub.subscribe() as first, hub.subscribe() as second:
        hub.publish(Message("change", "tasks"))
        assert first.get_nowait() == second.get_nowait() == Message("change", "tasks")

    hub.publish(Message("change", "tasks"))  # nobody listens any more
    assert first.empty()


async def test_hub_replaces_a_full_backlog_with_a_resync() -> None:
    hub = EventHub()
    async with hub.subscribe() as queue:
        for _ in range(QUEUE_SIZE + 1):
            hub.publish(Message("change", "tasks"))
        assert queue.get_nowait() == RESYNC
        assert queue.empty()


async def test_closing_the_hub_ends_every_stream() -> None:
    hub = EventHub()
    async with hub.subscribe() as open_before:
        hub.publish(Message("change", "tasks"))
        hub.close()
        assert open_before.get_nowait() is None  # the backlog no longer matters

        async with hub.subscribe() as opened_after:
            assert opened_after.get_nowait() is None


async def test_writes_notify_their_table(session: AsyncSession) -> None:
    notified: list[str] = []

    def capture(*args: Any) -> None:
        statement, parameters = args[2], args[3]
        if "pg_notify" in statement:
            channel, table = parameters.values()
            assert channel == CHANNEL
            notified.append(table)

    sync_engine = (await session.connection()).engine.sync_engine
    event.listen(sync_engine, "before_cursor_execute", capture)
    try:
        customer = Customer(name="Notify Inc")
        session.add(customer)
        await session.flush()
        assert notified == ["customers"]

        customer.name = "Notify Inc"  # same value: nothing changed
        await session.flush()
        assert notified == ["customers"]

        await session.execute(update(Customer).values(name="Notify GmbH"))
        assert notified == ["customers", "customers"]

        await session.execute(insert(Customer), [{"name": "Bulk AG"}, {"name": "Bulk KG"}])
        assert notified == ["customers", "customers", "customers"]
    finally:
        event.remove(sync_engine, "before_cursor_execute", capture)


async def test_listener_forwards_notifications(test_database_url: str) -> None:
    hub = EventHub()
    async with hub.subscribe() as queue:
        listener = asyncio.create_task(listen(hub, test_database_url))
        try:
            async with asyncio.timeout(5):
                assert await queue.get() == RESYNC  # connected

                url = make_url(test_database_url).set(drivername="postgresql")
                async with await psycopg.AsyncConnection.connect(
                    url.render_as_string(hide_password=False), autocommit=True
                ) as connection:
                    await connection.execute(f"NOTIFY {CHANNEL}, 'tasks'")

                assert await queue.get() == Message("change", "tasks")
        finally:
            listener.cancel()


async def test_stream_sends_changes(app: FastAPI, user: User) -> None:
    """Drives the ASGI app by hand: httpx2's ASGITransport waits for the whole body,
    and this one never ends."""
    hub = EventHub()

    async def override_user() -> User:
        return user

    app.dependency_overrides[get_event_hub] = lambda: hub
    app.dependency_overrides[get_stream_user] = override_user

    requested = False
    disconnected = asyncio.Event()
    sent: asyncio.Queue[AsgiMessage] = asyncio.Queue()

    async def receive() -> AsgiMessage:
        nonlocal requested
        if not requested:
            requested = True
            return {"type": "http.request", "body": b"", "more_body": False}
        await disconnected.wait()
        return {"type": "http.disconnect"}

    async def send(message: AsgiMessage) -> None:
        await sent.put(message)

    scope: Scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "path": "/api/events",
        "raw_path": b"/api/events",
        "query_string": b"",
        "headers": [],
        "scheme": "http",
        "server": ("test", 80),
        "client": ("test", 1234),
        "root_path": "",
    }
    server = asyncio.create_task(app(scope, receive, send))
    try:
        async with asyncio.timeout(5):
            start = await sent.get()
            assert start["status"] == 200
            assert dict(start["headers"])[b"content-type"].startswith(b"text/event-stream")

            hub.publish(Message("change", "tasks"))
            hub.publish(RESYNC)
            body = b""
            while body.count(b"\n\n") < 2:
                body += (await sent.get())["body"]
    finally:
        disconnected.set()
        server.cancel()

    assert body == b'event: change\ndata: {"table": "tasks"}\n\nevent: resync\n\n'
