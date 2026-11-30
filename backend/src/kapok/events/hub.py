"""Fans database change notifications out to the open event streams of this instance."""

import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Literal

import psycopg
from sqlalchemy import make_url

from kapok.events.notify import CHANNEL

log = logging.getLogger(__name__)

QUEUE_SIZE = 100
# How long to wait for a notification before checking that the connection still works.
IDLE_CHECK_SECONDS = 60.0
MAX_RETRY_SECONDS = 30.0


@dataclass(frozen=True)
class Message:
    """`change`: rows of `table` changed. `resync`: changes may have been missed,
    so clients should reload everything."""

    event: Literal["change", "resync"]
    table: str | None = None


RESYNC = Message("resync")


# What a subscriber receives: a message, or None when the server shuts down.
type Subscription = asyncio.Queue[Message | None]


class EventHub:
    def __init__(self) -> None:
        self._queues: set[Subscription] = set()
        self._closed = False

    @asynccontextmanager
    async def subscribe(self) -> AsyncGenerator[Subscription]:
        queue: Subscription = asyncio.Queue(maxsize=QUEUE_SIZE)
        if self._closed:
            queue.put_nowait(None)
        self._queues.add(queue)
        try:
            yield queue
        finally:
            self._queues.discard(queue)

    def publish(self, message: Message) -> None:
        for queue in self._queues:
            try:
                queue.put_nowait(message)
            except asyncio.QueueFull:
                # A client that stopped reading: replace its backlog with one resync.
                _replace_backlog(queue, RESYNC)

    def close(self) -> None:
        """Ends every stream, so the server can shut down (it waits for open requests)."""
        self._closed = True
        for queue in self._queues:
            _replace_backlog(queue, None)


def _replace_backlog(queue: Subscription, item: Message | None) -> None:
    while not queue.empty():
        queue.get_nowait()
    queue.put_nowait(item)


async def listen(hub: EventHub, database_url: str) -> None:
    """Runs until cancelled: LISTENs on one dedicated connection and reconnects when it drops."""
    url = make_url(database_url).set(drivername="postgresql").render_as_string(hide_password=False)
    delay = 1.0
    while True:
        try:
            async with await psycopg.AsyncConnection.connect(url, autocommit=True) as connection:
                await connection.execute(f"LISTEN {CHANNEL}")
                log.info("Listening for database changes")
                # Anything that happened while disconnected is unknown.
                hub.publish(RESYNC)
                delay = 1.0
                while True:
                    async for notify in connection.notifies(timeout=IDLE_CHECK_SECONDS):
                        hub.publish(Message("change", notify.payload))
                    await connection.execute("SELECT 1")  # raises if the connection died
        except psycopg.OperationalError as error:
            log.warning("Change listener lost its connection (%s); retrying in %.0fs", error, delay)
            await asyncio.sleep(delay)
            delay = min(delay * 2, MAX_RETRY_SECONDS)
