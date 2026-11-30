import uuid
from datetime import UTC, date, datetime
from typing import Any

from fastapi import status
from sqlalchemy import BigInteger, ColumnElement, Select, cast, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.costs.models import CostRate
from kapok.costs.schemas import CostRateCreate, CostRateUpdate
from kapok.errors import api_error
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User

ARCHIVED = "cost_rate_archived"
DATE_TAKEN = "cost_rate_date_taken"
NOT_FOUND = "cost_rate_not_found"
USER_INVALID = "cost_rate_user_invalid"


def _select_rates() -> Select[CostRate]:
    return select(CostRate).options(joinedload(CostRate.user))


async def list_rates(session: AsyncSession, user_id: uuid.UUID | None) -> list[CostRate]:
    """The versions in force, newest first (per person when `user_id` is given)."""
    query = _select_rates().where(CostRate.archived_at.is_(None))
    if user_id is not None:
        query = query.where(CostRate.user_id == user_id)
    return list(await session.scalars(query.order_by(CostRate.valid_from.desc())))


async def get_rate(session: AsyncSession, rate_id: uuid.UUID) -> CostRate:
    rate = await session.scalar(
        _select_rates().where(CostRate.id == rate_id).execution_options(populate_existing=True)
    )
    if rate is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return rate


async def create_rate(session: AsyncSession, data: CostRateCreate) -> CostRate:
    if await session.get(User, data.user_id) is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, USER_INVALID)
    await _check_date_free(session, data.user_id, data.valid_from)
    rate = CostRate(**data.model_dump())
    session.add(rate)
    await _commit_or_date_taken(session)
    return await get_rate(session, rate.id)


async def update_rate(session: AsyncSession, rate_id: uuid.UUID, data: CostRateUpdate) -> CostRate:
    rate = await get_rate(session, rate_id)
    if rate.archived_at is not None:
        if data.archived is False:
            await _check_date_free(session, rate.user_id, rate.valid_from)  # restoring it
        elif data.hourly_cost_cents is not None:
            # An archived version applies nowhere, so a change to it would have no effect.
            raise api_error(status.HTTP_409_CONFLICT, ARCHIVED)
    if data.hourly_cost_cents is not None:
        rate.hourly_cost_cents = data.hourly_cost_cents
    if data.archived is not None:
        rate.archived_at = (rate.archived_at or datetime.now(UTC)) if data.archived else None
    await _commit_or_date_taken(session)
    return await get_rate(session, rate.id)


async def _check_date_free(session: AsyncSession, user_id: uuid.UUID, valid_from: date) -> None:
    """One version per person and day: checked first, the unique index covers races."""
    taken = await session.scalar(
        select(CostRate.id).where(
            CostRate.user_id == user_id,
            CostRate.valid_from == valid_from,
            CostRate.archived_at.is_(None),
        )
    )
    if taken is not None:
        raise api_error(status.HTTP_409_CONFLICT, DATE_TAKEN)


async def _commit_or_date_taken(session: AsyncSession) -> None:
    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        if "uq_cost_rates_user_id_valid_from" in str(error.orig):
            raise api_error(status.HTTP_409_CONFLICT, DATE_TAKEN) from error
        raise


def entry_cost_rate() -> Any:
    """The cost rate valid for a time entry: its person's latest version on or before its
    day. A LATERAL subquery for report queries to LEFT JOIN onto TimeEntry (ON true), so
    the rate is looked up once per entry; its `hourly_cost_cents` is empty before the
    first version."""
    return (
        select(CostRate.hourly_cost_cents)
        .where(
            CostRate.user_id == TimeEntry.user_id,
            CostRate.valid_from <= TimeEntry.work_date,
            CostRate.archived_at.is_(None),
        )
        .order_by(CostRate.valid_from.desc())
        .limit(1)
        .correlate(TimeEntry)
        .lateral("entry_cost_rate")
    )


def entry_cost_cents(rate: ColumnElement[int | None]) -> ColumnElement[Any]:
    """What an entry cost at its cost rate (from entry_cost_rate): its hours rounded to two
    decimals times the rate, in whole cents, like entry_value_cents for revenue. Empty
    without a cost rate."""
    hundredths = (cast(TimeEntry.duration_minutes, BigInteger) * 100 + 30) // 60
    return (hundredths * rate + 50) // 100
