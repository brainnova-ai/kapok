"""Reservations ("Reservierungen"): time a project needs per week before it has tasks.
The planning reads them through `allocations_between`."""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime

from fastapi import status
from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.allocations.models import Allocation
from kapok.allocations.schemas import AllocationCreate, AllocationUpdate
from kapok.errors import api_error
from kapok.projects import service as projects
from kapok.projects.models import Project, not_template
from kapok.users.models import User

NOT_FOUND = "allocation_not_found"
PROJECT_INVALID = "allocation_project_invalid"
USER_INVALID = "allocation_user_invalid"
DATES_INVALID = "allocation_dates_invalid"


def _select_allocations() -> Select[Allocation]:
    return select(Allocation).options(joinedload(Allocation.project), joinedload(Allocation.user))


async def list_allocations(session: AsyncSession, project_id: uuid.UUID) -> list[Allocation]:
    """A project's reservations in force, earliest first."""
    query = (
        _select_allocations()
        .where(Allocation.project_id == project_id, Allocation.archived_at.is_(None))
        .order_by(Allocation.starts_on, Allocation.ends_on, Allocation.id)
    )
    return list(await session.scalars(query))


async def get_allocation(session: AsyncSession, allocation_id: uuid.UUID) -> Allocation:
    allocation = await session.scalar(
        _select_allocations()
        .where(Allocation.id == allocation_id)
        .execution_options(populate_existing=True)
    )
    if allocation is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return allocation


async def _check_project(session: AsyncSession, project_id: uuid.UUID) -> None:
    """Reservations are planned for projects that count in the planning: neither
    templates nor archived ones."""
    project = (
        await session.execute(
            select(Project.is_template, Project.archived_at).where(Project.id == project_id)
        )
    ).one_or_none()
    if project is None:
        raise api_error(status.HTTP_404_NOT_FOUND, projects.NOT_FOUND)
    if project.is_template or project.archived_at is not None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, PROJECT_INVALID)


async def _check_user(session: AsyncSession, user_id: uuid.UUID | None) -> None:
    """Someone (no person) or an active person."""
    if user_id is None:
        return
    user = await session.get(User, user_id)
    if user is None or not user.active:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, USER_INVALID)


def _check_dates(start: date, end: date) -> None:
    if start > end:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, DATES_INVALID)


async def create_allocation(session: AsyncSession, data: AllocationCreate) -> Allocation:
    await _check_project(session, data.project_id)
    await _check_user(session, data.user_id)
    _check_dates(data.starts_on, data.ends_on)
    allocation = Allocation(**data.model_dump())
    session.add(allocation)
    await session.commit()
    return await get_allocation(session, allocation.id)


async def update_allocation(
    session: AsyncSession, allocation_id: uuid.UUID, data: AllocationUpdate
) -> Allocation:
    allocation = await get_allocation(session, allocation_id)
    changes = data.model_dump(exclude_unset=True)
    for required in ("minutes_per_week", "starts_on", "ends_on", "note"):
        if required in changes and changes[required] is None:
            del changes[required]  # these can't be cleared
    # Checked only when it changes: a person who has left meanwhile stays on the
    # reservations they had, like on tasks.
    if "user_id" in changes and changes["user_id"] != allocation.user_id:
        await _check_user(session, changes["user_id"])
    # Restoring one is like creating it: its project may have been archived meanwhile.
    if changes.get("archived") is False and allocation.archived_at is not None:
        await _check_project(session, allocation.project_id)
    # Checked before anything on the stored reservation changes.
    _check_dates(
        changes.get("starts_on", allocation.starts_on), changes.get("ends_on", allocation.ends_on)
    )
    if (archived := changes.pop("archived", None)) is not None:
        allocation.archived_at = (allocation.archived_at or datetime.now(UTC)) if archived else None
    for field, value in changes.items():
        setattr(allocation, field, value)
    await session.commit()
    return await get_allocation(session, allocation.id)


# --- for the planning --------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class AllocationRow:
    """A reservation as the planning reads it: plain values, nothing loaded."""

    project_id: uuid.UUID
    # Empty: someone, not decided yet who.
    user_id: uuid.UUID | None
    minutes_per_week: int
    # Both days included.
    starts_on: date
    ends_on: date


async def allocations_between(
    session: AsyncSession, date_from: date, date_to: date
) -> list[AllocationRow]:
    """The reservations in force that touch the range (both days included), of projects
    that count in the planning: neither archived nor templates. Earliest first. A person
    may have left meanwhile; the planning treats them like an inactive assignee."""
    rows = await session.execute(
        select(
            Allocation.project_id,
            Allocation.user_id,
            Allocation.minutes_per_week,
            Allocation.starts_on,
            Allocation.ends_on,
        )
        .join(Allocation.project)
        .where(
            Allocation.archived_at.is_(None),
            Allocation.starts_on <= date_to,
            Allocation.ends_on >= date_from,
            Project.archived_at.is_(None),
            not_template(),
        )
        .order_by(Allocation.starts_on, Allocation.id)
    )
    return [
        AllocationRow(
            project_id=row.project_id,
            user_id=row.user_id,
            minutes_per_week=row.minutes_per_week,
            starts_on=row.starts_on,
            ends_on=row.ends_on,
        )
        for row in rows
    ]
