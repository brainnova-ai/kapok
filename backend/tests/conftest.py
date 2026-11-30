import asyncio
from collections.abc import AsyncGenerator, AsyncIterator, Callable, Generator, Iterator
from contextlib import AbstractContextManager, asynccontextmanager, contextmanager
from pathlib import Path

import httpx2
import pytest
from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, create_async_engine

from kapok.config import get_settings
from kapok.db.session import get_session
from kapok.main import create_app
from kapok.notifications import lazy
from kapok.tasks import service as tasks_service
from kapok.users.deps import get_current_user
from kapok.users.models import User, UserRole

BACKEND_DIR = Path(__file__).parent.parent


@pytest.fixture(scope="session")
def anyio_backend() -> tuple[str, dict[str, object]]:
    # psycopg's async mode can't use Windows' default ProactorEventLoop.
    return "asyncio", {"loop_factory": asyncio.SelectorEventLoop}


@pytest.fixture(scope="session")
def test_database_url() -> str:
    url = get_settings().test_database_url
    if url is None:
        pytest.fail("TEST_DATABASE_URL is not set (see backend/.env.example)")
    return url


@pytest.fixture(scope="session", autouse=True)
def migrated_database(test_database_url: str) -> None:
    """Run all migrations down and up once per test run, so tests also cover migrations."""
    config = Config(toml_file=str(BACKEND_DIR / "pyproject.toml"))
    config.attributes["database_url"] = test_database_url
    command.downgrade(config, "base")
    command.upgrade(config, "head")


@pytest.fixture(autouse=True)
def jour_fixe_switch(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> Iterator[None]:
    """JOUR_FIXE is on, whatever the local .env says, except with the marker `jour_fixe_off`."""
    off = request.node.get_closest_marker("jour_fixe_off") is not None
    monkeypatch.setenv("JOUR_FIXE", "false" if off else "true")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture(autouse=True)
def without_jour_fixe_tasks(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> None:
    """New projects start empty in tests (their first task is WEB-1), except where the
    "Jour fixe" task every customer project gets is tested (marker `jour_fixe_tasks`)."""
    if request.node.get_closest_marker("jour_fixe_tasks") is None:

        async def skip(*_args: object) -> None:
            return None

        monkeypatch.setattr(tasks_service, "add_jour_fixe_task", skip)


@pytest.fixture(autouse=True)
def forget_week_conflicts() -> None:
    """The conflicts the bell keeps for an hour are another test's data."""
    lazy._week_conflicts.clear()  # pyright: ignore[reportPrivateUsage]


@pytest.fixture(scope="session")
def engine(test_database_url: str) -> AsyncEngine:
    """One engine, pooled as in production: its compiled statements and its connections'
    prepared ones (Postgres plans) carry over from test to test."""
    return create_async_engine(test_database_url)


@pytest.fixture
async def session(engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    """A session inside a transaction that is rolled back after each test.

    Code under test may call `commit()`; with `create_savepoint` that only
    releases a savepoint, so nothing leaks between tests.
    """
    async with engine.connect() as connection:
        transaction = await connection.begin()
        async with AsyncSession(
            bind=connection,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        ) as session:
            yield session
        await transaction.rollback()


@pytest.fixture
async def user(session: AsyncSession) -> User:
    user = User(email="tester@example.com", name="Tester", role=UserRole.ADMIN)
    session.add(user)
    await session.commit()
    return user


@pytest.fixture(scope="session")
def shared_app() -> FastAPI:
    """Built once: building the app's routes takes a third of a second, too long for every test."""
    return create_app()


@pytest.fixture
def app(
    request: pytest.FixtureRequest, shared_app: FastAPI, session: AsyncSession, user: User
) -> Iterator[FastAPI]:
    """The app with its requests using the test session and running as `user`.

    Tests share one app; what a test overrides is undone after it. Tests that change the app
    itself (mount routes, start Claude's endpoint, which runs once per app) are marked
    `fresh_app` and get their own.
    """
    app = create_app() if request.node.get_closest_marker("fresh_app") else shared_app
    original_overrides = dict(app.dependency_overrides)
    original_mcp_session = app.state.open_mcp_session

    async def override_session() -> AsyncGenerator[AsyncSession]:
        # Like a real request, a failed one leaves nothing behind (e.g. a write the locked
        # months check refused while flushing). It's rolled back to a savepoint, so the test's
        # own objects stay loaded; a commit in the request releases the savepoint.
        savepoint = await session.begin_nested()
        try:
            yield session
        except Exception:
            if session.in_nested_transaction():
                await savepoint.rollback()
            raise
        if session.in_nested_transaction():
            await savepoint.commit()

    async def override_user() -> User:
        return user

    app.dependency_overrides[get_session] = override_session
    app.dependency_overrides[get_current_user] = override_user
    # The MCP endpoint opens its sessions itself (mounted outside FastAPI's dependencies).
    app.state.open_mcp_session = asynccontextmanager(override_session)
    yield app
    app.dependency_overrides.clear()
    app.dependency_overrides.update(original_overrides)
    app.state.open_mcp_session = original_mcp_session


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx2.AsyncClient]:
    """An API client whose requests use the test session and run as `user`."""
    transport = httpx2.ASGITransport(app=app)
    async with httpx2.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


type ActAs = Callable[[User], AbstractContextManager[None]]


@pytest.fixture
def act_as(app: FastAPI) -> ActAs:
    """`with act_as(anna):` runs the requests inside as someone other than `user`."""

    @contextmanager
    def acting(someone: User) -> Generator[None]:
        original = app.dependency_overrides[get_current_user]

        async def override_user() -> User:
            return someone

        app.dependency_overrides[get_current_user] = override_user
        try:
            yield
        finally:
            app.dependency_overrides[get_current_user] = original

    return acting
