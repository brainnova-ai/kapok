import re
import unicodedata
import uuid
from collections.abc import Sequence
from datetime import UTC, date, datetime
from functools import lru_cache

from fastapi import status
from sqlalchemy import Date, Select, case, func, literal, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload, with_expression

from kapok.customers import service as customers
from kapok.customers.models import Customer
from kapok.dates import local_today, month_bounds
from kapok.errors import api_error, violated_constraint
from kapok.projects.budget import BudgetPeriod
from kapok.projects.models import Project, ProjectColor, not_template
from kapok.projects.schemas import ProjectCreate, ProjectUpdate
from kapok.tasks.totals import (
    project_budget_recent_minutes,
    project_budget_used_minutes,
    project_budget_used_value_cents,
    project_estimate_minutes,
    project_logged_minutes,
)
from kapok.users.models import User

NAME_TAKEN = "project_name_taken"
TEMPLATE_NAME_TAKEN = "template_name_taken"
NOT_FOUND = "project_not_found"
CUSTOMER_REQUIRED = "project_customer_required"
OWNER_INVALID = "project_owner_invalid"

# Templates aren't billed, so they have none of these.
_BILLING_FIELDS = ("customer_id", "hourly_rate_cents", "budget_minutes")
GITHUB_REPO_TAKEN = "project_github_repo_taken"


async def _check_github_repos(
    session: AsyncSession, repos: list[str], project_id: uuid.UUID | None = None
) -> list[str]:
    """The repositories once each, sorted; 409 when another project (not archived) has
    one of them, since an issue can only become one task."""
    repos = sorted(set(repos))
    if repos:
        taken = await session.scalar(
            select(Project.id).where(
                Project.github_repos.overlap(repos),
                Project.archived_at.is_(None),
                Project.id != project_id if project_id is not None else literal(True),
            )
        )
        if taken is not None:
            raise api_error(status.HTTP_409_CONFLICT, GITHUB_REPO_TAKEN)
    return repos


def _select_projects() -> Select[Project]:
    return _select_projects_on(local_today())  # a monthly budget counts the current month


@lru_cache(maxsize=2)
def _select_projects_on(today: date) -> Select[Project]:
    """Built once per day: building it takes longer than running it."""
    month, _ = month_bounds(today)
    return select(Project).options(
        joinedload(Project.customer),
        selectinload(Project.owners),
        with_expression(Project.estimate_minutes, project_estimate_minutes()),
        with_expression(Project.logged_minutes, project_logged_minutes()),
        with_expression(Project.budget_used_minutes, project_budget_used_minutes(today)),
        with_expression(Project.budget_used_value_cents, project_budget_used_value_cents(today)),
        with_expression(Project.budget_recent_minutes, project_budget_recent_minutes(today)),
        with_expression(Project.budget_counted_on, literal(today, Date)),
        with_expression(
            Project.budget_month,
            case((Project.budget_period == BudgetPeriod.MONTHLY, literal(month, Date))),
        ),
    )


async def list_projects(
    session: AsyncSession,
    *,
    customer_id: uuid.UUID | None,
    include_archived: bool,
    templates: bool = False,
) -> list[Project]:
    """Projects by customer and name, or with `templates` the templates by name."""
    query = (
        _select_projects()
        .outerjoin(Project.customer)
        .where(Project.is_template.is_(templates))
        .order_by(func.lower(Customer.name), func.lower(Project.name))
    )
    if customer_id is not None:
        query = query.where(Project.customer_id == customer_id)
    if not include_archived:
        query = query.where(Project.archived_at.is_(None))
    return list(await session.scalars(query))


async def get_project(session: AsyncSession, project_id: uuid.UUID) -> Project:
    project = await session.scalar(
        _select_projects().where(Project.id == project_id).execution_options(populate_existing=True)
    )
    if project is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return project


async def require_project(session: AsyncSession, project_id: uuid.UUID) -> Project:
    """The project without its totals, for checking it exists (404 if not): get_project
    adds them up, which a write that only needs the project's id doesn't."""
    project = await session.get(Project, project_id)
    if project is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return project


async def get_project_by_key(session: AsyncSession, key: str) -> Project:
    project = await session.scalar(_select_projects().where(Project.key == key.upper()))
    if project is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return project


_UMLAUTS = str.maketrans({"Ä": "AE", "Ö": "OE", "Ü": "UE", "ß": "SS", "ẞ": "SS"})


def _ascii_upper(word: str) -> str:
    decomposed = unicodedata.normalize("NFD", word.upper().translate(_UMLAUTS))
    return re.sub(r"[^A-Z0-9]", "", decomposed)


TEMPLATE_KEY_PREFIX = "V"


def key_from_name(name: str) -> str:
    """Initials for several words ("Website Relaunch" → "WR"), else the first three letters
    ("Website" → "WEB"). Words starting with a digit are skipped, since keys start with a letter.
    """
    words = [w for w in map(_ascii_upper, re.split(r"[\s\-_/.&+]+", name)) if w[:1].isalpha()]
    if len(words) > 1:
        return "".join(word[0] for word in words[:4])
    key = words[0][:3] if words else ""
    return key if len(key) >= 2 else "PRJ"


async def free_key(session: AsyncSession, base: str) -> str:
    """`base`, or `base` with the lowest free number ("WEB2", "WEB3", …)."""
    taken = set(await session.scalars(select(Project.key).where(Project.key.startswith(base))))
    if base not in taken:
        return base
    number = 2
    while f"{base}{number}" in taken:
        number += 1
    return f"{base}{number}"


async def least_used_color(session: AsyncSession) -> ProjectColor:
    """The color fewest active projects have; ties go to the earlier one in the palette."""
    rows = await session.execute(
        select(Project.color, func.count())
        .where(Project.archived_at.is_(None), not_template())
        .group_by(Project.color)
    )
    counts: dict[ProjectColor, int] = dict(rows.all())
    return min(ProjectColor, key=lambda color: counts.get(color, 0))


async def create_project(session: AsyncSession, data: ProjectCreate) -> Project:
    project = await add_project(session, data)
    await session.commit()
    return await get_project(session, project.id)


async def add_project(session: AsyncSession, data: ProjectCreate) -> Project:
    """Inserts the project without committing, so that copying tasks into it (tasks.service)
    commits together with it, or not at all."""
    values = data.model_dump(exclude={"owner_ids"})
    owners = await _owners(session, data.owner_ids)
    if data.is_template:
        values.update(dict.fromkeys(_BILLING_FIELDS))
        values["github_repos"] = []  # templates aren't worked on
    elif data.customer_id is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, CUSTOMER_REQUIRED)
    else:
        await customers.get_customer(session, data.customer_id)  # 404 if it doesn't exist
        values["github_repos"] = await _check_github_repos(session, data.github_repos)
    values["color"] = data.color or await least_used_color(session)
    # Templates' keys start with V (Vorlage), so they don't take the key a real project of the
    # same name wants ("Website": template VWEB, project WEB).
    base = (
        f"{TEMPLATE_KEY_PREFIX}{key_from_name(data.name)}"
        if data.is_template
        else key_from_name(data.name)
    )
    attempts = 0
    while True:
        project = Project(**values, key=await free_key(session, base))
        project.owners = owners
        try:
            # In a savepoint: a failed insert undoes only itself, and objects loaded
            # before (such as the tasks to copy) stay loaded.
            async with session.begin_nested():
                session.add(project)
            return project
        except IntegrityError as error:
            _raise_if_name_taken(error)
            # Someone created a project with the same key at the same moment; take the next one.
            attempts += 1
            if violated_constraint(error) != "uq_projects_key" or attempts == 3:
                raise


async def update_project(
    session: AsyncSession, project_id: uuid.UUID, data: ProjectUpdate
) -> Project:
    project = await get_project(session, project_id)
    changes = data.model_dump(exclude_unset=True)

    if (archived := changes.pop("archived", None)) is not None:
        project.archived_at = (project.archived_at or datetime.now(UTC)) if archived else None
    if (owner_ids := changes.pop("owner_ids", None)) is not None:
        project.owners = await _owners(session, owner_ids)
    for required in (
        "customer_id",
        "name",
        "color",
        "billable_default",
        "budget_period",
    ):
        if required in changes and changes[required] is None:
            del changes[required]  # these can't be cleared
    if project.is_template:
        for field in (*_BILLING_FIELDS, "github_repos"):
            changes.pop(field, None)  # ignored, as on create
    if changes.get("github_repos") is not None:
        changes["github_repos"] = await _check_github_repos(
            session, changes["github_repos"], project.id
        )
    elif "github_repos" in changes:
        del changes["github_repos"]
    if "customer_id" in changes:
        # Its time moves along, so the commit fails (409 project_month_locked) while a month
        # with time in this project is locked for either customer (billing/guard.py).
        await customers.get_customer(session, changes["customer_id"])
    for field, value in changes.items():
        setattr(project, field, value)

    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        _raise_if_name_taken(error)
        raise
    return await get_project(session, project.id)


# The unique indexes on names, and the error for each.
_NAME_TAKEN_CODES = {
    "uq_projects_customer_name_lower": NAME_TAKEN,  # per customer
    "uq_projects_template_name_lower": TEMPLATE_NAME_TAKEN,  # among templates
}


def _raise_if_name_taken(error: IntegrityError) -> None:
    if (code := _NAME_TAKEN_CODES.get(violated_constraint(error))) is not None:
        raise api_error(status.HTTP_409_CONFLICT, code) from error


async def _owners(session: AsyncSession, user_ids: Sequence[uuid.UUID]) -> list[User]:
    """The owners for `user_ids`: active teammates only (422 otherwise), each once."""
    unique_ids = set(user_ids)
    if not unique_ids:
        return []
    users = list(await session.scalars(select(User).where(User.id.in_(unique_ids), User.active)))
    if len(users) != len(unique_ids):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, OWNER_INVALID)
    return users
