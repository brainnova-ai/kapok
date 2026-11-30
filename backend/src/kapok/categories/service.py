import uuid
from datetime import UTC, datetime

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.categories.models import Category
from kapok.categories.schemas import CategoryCreate, CategoryUpdate
from kapok.errors import api_error

NAME_TAKEN = "category_name_taken"
NOT_FOUND = "category_not_found"
# A task's category that doesn't exist or is archived.
INVALID = "category_invalid"


async def list_categories(session: AsyncSession, *, include_archived: bool) -> list[Category]:
    query = select(Category).order_by(func.lower(Category.name))
    if not include_archived:
        query = query.where(Category.archived_at.is_(None))
    return list(await session.scalars(query))


async def get_category(session: AsyncSession, category_id: uuid.UUID) -> Category:
    # Fresh: after a refused name the session was rolled back, expiring what it held.
    category = await session.get(Category, category_id, populate_existing=True)
    if category is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return category


async def name_of(session: AsyncSession, category_id: uuid.UUID | None) -> str | None:
    if category_id is None:
        return None
    category = await session.get(Category, category_id)
    return None if category is None else category.name


async def check_choosable(session: AsyncSession, category_id: uuid.UUID | None) -> None:
    """For a task: none, or one that exists and isn't archived (422 otherwise)."""
    if category_id is None:
        return
    category = await session.get(Category, category_id)
    if category is None or category.archived_at is not None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, INVALID)


async def create_category(session: AsyncSession, data: CategoryCreate) -> Category:
    category = Category(**data.model_dump())
    session.add(category)
    await _commit_or_name_taken(session)
    await session.refresh(category)
    return category


async def update_category(
    session: AsyncSession, category_id: uuid.UUID, data: CategoryUpdate
) -> Category:
    category = await get_category(session, category_id)
    changes = data.model_dump(exclude_unset=True)
    if (archived := changes.pop("archived", None)) is not None:
        category.archived_at = (category.archived_at or datetime.now(UTC)) if archived else None
    if changes.get("name") is not None:
        category.name = changes["name"]
    await _commit_or_name_taken(session)
    await session.refresh(category)
    return category


async def _commit_or_name_taken(session: AsyncSession) -> None:
    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        if "uq_categories_name_lower" in str(error.orig):
            raise api_error(status.HTTP_409_CONFLICT, NAME_TAKEN) from error
        raise
