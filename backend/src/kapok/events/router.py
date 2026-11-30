from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from fastapi.sse import EventSourceResponse, ServerSentEvent

from kapok.db.session import get_sessionmaker
from kapok.events.hub import EventHub
from kapok.users.deps import get_current_user
from kapok.users.models import User

router = APIRouter(tags=["events"])


def get_event_hub(request: Request) -> EventHub:
    hub: EventHub = request.app.state.events
    return hub


async def get_stream_user(request: Request, response: Response) -> User:
    """Like `CurrentUser`, but releases its database connection right away instead of
    holding it for as long as the stream stays open."""
    async with get_sessionmaker()() as session:
        return await get_current_user(request, response, session)


# Not in the OpenAPI spec: the browser's EventSource reads it, not the generated client.
@router.get("/events", response_class=EventSourceResponse, include_in_schema=False)
async def stream_events(
    hub: Annotated[EventHub, Depends(get_event_hub)],
    _user: Annotated[User, Depends(get_stream_user)],
) -> AsyncIterator[ServerSentEvent]:
    """Server-sent events: `change` with `{"table": ...}` after each committed change,
    `resync` when changes may have been missed. The stream ends when the server shuts
    down; the browser then reconnects on its own."""
    async with hub.subscribe() as queue:
        while (message := await queue.get()) is not None:
            data = None if message.table is None else {"table": message.table}
            yield ServerSentEvent(event=message.event, data=data)
