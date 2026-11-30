import asyncio
import logging
import signal
import threading
from collections.abc import AsyncGenerator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager, suppress
from types import FrameType

from fastapi import APIRouter, FastAPI
from fastapi.routing import APIRoute
from mcp.server.transport_security import TransportSecuritySettings
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.activity.router import router as activity_router
from kapok.allocations.router import router as allocations_router
from kapok.auth.origin import SameOriginChanges
from kapok.auth.router import router as auth_router
from kapok.billing import guard as billing_guard
from kapok.billing.router import router as billing_router
from kapok.capacity.router import router as capacity_router
from kapok.categories.router import router as categories_router
from kapok.comments.router import router as comments_router
from kapok.config import get_settings
from kapok.costs.router import router as costs_router
from kapok.customers.router import router as customers_router
from kapok.dates import local_today
from kapok.db.session import get_sessionmaker
from kapok.errors import error_responses
from kapok.events import notify
from kapok.events.hub import EventHub, listen
from kapok.events.router import router as events_router
from kapok.feedback.router import router as feedback_router
from kapok.files.router import router as files_router
from kapok.frontend import serve_frontend
from kapok.github.router import router as github_router
from kapok.github.router import webhook_router as github_webhook_router
from kapok.google_calendar.router import router as calendar_router
from kapok.health.router import router as health_router
from kapok.instance.router import router as instance_router
from kapok.logs import configure_logging
from kapok.mail.service import run_emails
from kapok.mcp.auth import McpWithoutSlash, RequireToken, caller_from_request
from kapok.mcp.server import build_server
from kapok.notifications.router import router as notifications_router
from kapok.oauth.router import router as oauth_router
from kapok.oauth.router import well_known as oauth_well_known
from kapok.project_notes.router import router as project_notes_router
from kapok.projects.router import router as projects_router
from kapok.rates.router import router as rates_router
from kapok.reports.router import router as reports_router
from kapok.search.router import router as search_router
from kapok.tasks import service as tasks
from kapok.tasks.router import router as tasks_router
from kapok.time_entries.router import router as time_entries_router
from kapok.timing import RequestTiming
from kapok.tokens.router import router as tokens_router
from kapok.users.router import router as users_router
from kapok.views.router import favorite_tasks_router
from kapok.views.router import router as views_router
from kapok.workload.router import router as workload_router


def operation_id(route: APIRoute) -> str:
    """Use the endpoint function name (`list_customers`) as OpenAPI operationId, so the
    generated frontend client gets readable names (`useListCustomers`)."""
    return route.name


# How often repeating tasks are checked for a new period (also once at startup).
REPEAT_CHECK_SECONDS = 15 * 60

logger = logging.getLogger(__name__)


async def spawn_repeating_tasks() -> None:
    """Creates the next task of each repeating series once its period has started. Runs
    until cancelled; a failed run is logged and retried next time."""
    while True:
        try:
            async with get_sessionmaker()() as session:
                created = await tasks.spawn_repeats(session, local_today())
            if created:
                logger.info("Created %d repeating tasks", created)
        except Exception:
            logger.exception("Creating repeating tasks failed")
        await asyncio.sleep(REPEAT_CHECK_SECONDS)


def close_streams_on_exit(hub: EventHub) -> None:
    """uvicorn waits for open requests before it stops, and event streams never end on
    their own. So on SIGINT/SIGTERM (Ctrl-C, reload, Cloud Run shutdown) the streams are
    closed first, then uvicorn's own handler runs."""
    if threading.current_thread() is not threading.main_thread():
        return  # signals can only be handled there
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        previous = signal.getsignal(sig)
        if not callable(previous):
            continue

        def handler(
            signum: int,
            frame: FrameType | None,
            previous: Callable[[int, FrameType | None], object] = previous,
        ) -> None:
            loop.call_soon_threadsafe(hub.close)
            previous(signum, frame)

        signal.signal(sig, handler)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """Keeps the database change listener, the repeating tasks, the emails (mail/) and
    the MCP endpoint's session manager running while the app serves requests."""
    hub: EventHub = app.state.events
    close_streams_on_exit(hub)
    background = [
        asyncio.create_task(listen(hub, get_settings().database_url)),
        asyncio.create_task(spawn_repeating_tasks()),
        asyncio.create_task(run_emails()),
    ]
    async with app.state.mcp.session_manager.run():
        yield
    for task in background:
        task.cancel()
    for task in background:
        with suppress(asyncio.CancelledError):
            await task


def open_session() -> AbstractAsyncContextManager[AsyncSession]:
    return get_sessionmaker()()


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level, settings.log_format)
    notify.install()
    billing_guard.install()

    app = FastAPI(
        lifespan=lifespan,
        title="kapok",
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        generate_unique_id_function=operation_id,
    )

    # Changes only from the app's own pages (auth/origin.py): 403 auth_origin_invalid.
    app.add_middleware(SameOriginChanges)

    api = APIRouter(prefix="/api")
    api.include_router(health_router)
    api.include_router(instance_router)
    api.include_router(auth_router)
    # GitHub's webhook (github/): signed with its own secret, no session.
    api.include_router(github_webhook_router)
    # Signing in from Claude (oauth/): its own endpoints, two of them need a session.
    api.include_router(oauth_router)
    # Everything else needs someone signed in (users/deps.py): 401 auth_required.
    signed_in = APIRouter(responses=error_responses(401, 403))
    signed_in.include_router(customers_router)
    signed_in.include_router(projects_router)
    signed_in.include_router(project_notes_router)
    signed_in.include_router(tasks_router)
    signed_in.include_router(categories_router)
    signed_in.include_router(activity_router)
    signed_in.include_router(comments_router)
    signed_in.include_router(github_router)
    signed_in.include_router(notifications_router)
    signed_in.include_router(time_entries_router)
    signed_in.include_router(billing_router)
    signed_in.include_router(rates_router)
    signed_in.include_router(capacity_router)
    signed_in.include_router(allocations_router)
    signed_in.include_router(reports_router)
    signed_in.include_router(workload_router)
    signed_in.include_router(costs_router)
    signed_in.include_router(search_router)
    signed_in.include_router(users_router)
    signed_in.include_router(views_router)
    signed_in.include_router(favorite_tasks_router)
    signed_in.include_router(feedback_router)
    signed_in.include_router(files_router)
    signed_in.include_router(calendar_router)
    signed_in.include_router(events_router)
    signed_in.include_router(tokens_router)
    api.include_router(signed_in)
    app.include_router(api)
    app.include_router(oauth_well_known)
    app.state.events = EventHub()

    # Claude's endpoint (MCP, see mcp/ and docs/mcp.md), for personal access tokens only.
    # The database session is looked up per use, so tests can swap it (app.state).
    app.state.open_mcp_session = open_session

    def mcp_session() -> AbstractAsyncContextManager[AsyncSession]:
        return app.state.open_mcp_session()

    mcp = build_server(mcp_session, caller_from_request)
    app.state.mcp = mcp
    endpoint = mcp.streamable_http_app(
        streamable_http_path="/",
        # Every request stands alone, so any worker can serve it.
        stateless_http=True,
        transport_security=TransportSecuritySettings(
            allowed_hosts=settings.mcp_allowed_hosts,
            # Clients that send an Origin (e.g. MCP Inspector) may come from the same hosts.
            allowed_origins=[
                f"{scheme}://{host}"
                for host in settings.mcp_allowed_hosts
                for scheme in ("http", "https")
            ],
        ),
    )
    app.mount("/api/mcp", RequireToken(endpoint, mcp_session))
    # The address without its slash works too (as Claude may have been given it).
    app.add_middleware(McpWithoutSlash)
    # Each API request's duration in the log (timing.py); added last, so it's outermost
    # and covers the other middleware too.
    app.add_middleware(RequestTiming)

    if settings.static_dir is not None:
        if settings.static_dir.is_dir():
            serve_frontend(app, settings.static_dir)
        else:
            logger.warning(
                "STATIC_DIR %s does not exist; not serving the frontend", settings.static_dir
            )

    return app


app = create_app()
