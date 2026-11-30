import logging
import uuid
from datetime import UTC, datetime
from urllib.parse import urlsplit

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.customers import favicon
from kapok.customers.models import Customer
from kapok.customers.schemas import CustomerCreate, CustomerUpdate
from kapok.errors import api_error
from kapok.files.models import NAME_MAX, StoredFile
from kapok.files.storage import FileStorage
from kapok.users.models import User

NAME_TAKEN = "customer_name_taken"
NOT_FOUND = "customer_not_found"
LOGO_INVALID = "customer_logo_invalid"
LOGO_NOT_FOUND = "customer_logo_not_found"

log = logging.getLogger(__name__)


async def list_customers(session: AsyncSession, *, include_archived: bool) -> list[Customer]:
    query = select(Customer).order_by(func.lower(Customer.name))
    if not include_archived:
        query = query.where(Customer.archived_at.is_(None))
    return list(await session.scalars(query))


async def get_customer(session: AsyncSession, customer_id: uuid.UUID) -> Customer:
    customer = await session.get(Customer, customer_id)
    if customer is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return customer


async def create_customer(
    session: AsyncSession, storage: FileStorage, data: CustomerCreate, user: User
) -> Customer:
    customer = Customer(
        name=data.name,
        default_hourly_rate_cents=data.default_hourly_rate_cents,
        website=data.website or None,
    )
    session.add(customer)
    if data.logo_file_id is not None:
        await _use_upload(session, customer, data.logo_file_id)
    else:
        await _fetch_logo(session, storage, customer, user)
    await _commit_or_name_taken(session)
    await session.refresh(customer)
    return customer


async def update_customer(
    session: AsyncSession,
    storage: FileStorage,
    customer_id: uuid.UUID,
    data: CustomerUpdate,
    user: User,
) -> Customer:
    customer = await get_customer(session, customer_id)
    changes = data.model_dump(exclude_unset=True)

    if (archived := changes.pop("archived", None)) is not None:
        customer.archived_at = (customer.archived_at or datetime.now(UTC)) if archived else None
    if "name" in changes and changes["name"] is None:
        del changes["name"]  # the name can't be cleared
    website_before = customer.website
    if "website" in changes:
        changes["website"] = changes["website"] or None
    uploaded = "logo_file_id" in changes
    logo_file_id = changes.pop("logo_file_id", None)
    for field, value in changes.items():
        setattr(customer, field, value)

    if uploaded:
        if logo_file_id is None:
            customer.logo_file_id = None
            customer.logo_from_website = False
        else:
            await _use_upload(session, customer, logo_file_id)
    elif customer.website != website_before and (
        customer.logo_file_id is None or customer.logo_from_website
    ):
        # A new website brings its icon; a logo uploaded by hand stays.
        customer.logo_file_id = None
        customer.logo_from_website = False
        await _fetch_logo(session, storage, customer, user)

    await _commit_or_name_taken(session)
    await session.refresh(customer)
    return customer


async def refresh_logo(
    session: AsyncSession, storage: FileStorage, customer_id: uuid.UUID, user: User
) -> Customer:
    """The website's icon again as the logo (it may have changed); 422
    `customer_logo_not_found` without a website or when none can be found there."""
    customer = await get_customer(session, customer_id)
    if not await _fetch_logo(session, storage, customer, user):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, LOGO_NOT_FOUND)
    await session.commit()
    await session.refresh(customer)
    return customer


async def _use_upload(session: AsyncSession, customer: Customer, file_id: uuid.UUID) -> None:
    """An uploaded image as the logo: one attached to no task or project, not
    archived; 422 `customer_logo_invalid` otherwise."""
    stored = await session.get(StoredFile, file_id)
    if (
        stored is None
        or not stored.content_type.startswith("image/")
        or stored.task_id is not None
        or stored.project_id is not None
        or stored.archived_at is not None
    ):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, LOGO_INVALID)
    customer.logo_file_id = stored.id
    customer.logo_from_website = False


async def _fetch_logo(
    session: AsyncSession, storage: FileStorage, customer: Customer, user: User
) -> bool:
    """The website's icon as the logo, stored like an upload; whether one was found. A
    logo that can't be stored is left out: the customer is saved all the same."""
    if not customer.website:
        return False
    icon = await favicon.get_fetcher().fetch(customer.website)
    if icon is None:
        return False
    url = favicon.website_url(customer.website) or customer.website
    host = urlsplit(url).hostname or "website"
    # Its id up front, so the file is stored before any row points at it.
    file_id = uuid.uuid7()
    try:
        await storage.save(str(file_id), icon.data, icon.content_type)
    except Exception:
        log.exception("Couldn't store the logo of %s", host)
        return False
    customer.logo_file = StoredFile(
        id=file_id,
        uploaded_by_id=user.id,
        content_type=icon.content_type,
        size_bytes=len(icon.data),
        name=f"Logo {host}"[:NAME_MAX],
    )
    customer.logo_from_website = True
    return True


async def _commit_or_name_taken(session: AsyncSession) -> None:
    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        if "uq_customers_name_lower" in str(error.orig):
            raise api_error(status.HTTP_409_CONFLICT, NAME_TAKEN) from error
        raise
