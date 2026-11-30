import asyncio
import logging
from typing import Literal

from fastapi import APIRouter, status
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from kapok.db.session import SessionDep
from kapok.errors import api_error, error_responses

router = APIRouter(prefix="/health", tags=["health"])

# Container health checks call this every few seconds; a database that doesn't answer by
# then counts as down instead of piling up requests.
DATABASE_TIMEOUT_SECONDS = 3

logger = logging.getLogger(__name__)


class HealthResponse(BaseModel):
    status: Literal["ok"]


@router.get("", responses=error_responses(status.HTTP_503_SERVICE_UNAVAILABLE))
async def get_health(session: SessionDep) -> HealthResponse:
    """Ok when the app can reach its database; a 503 otherwise. Needs no sign-in."""
    try:
        async with asyncio.timeout(DATABASE_TIMEOUT_SECONDS):
            await session.execute(text("SELECT 1"))
    except (SQLAlchemyError, OSError) as error:  # OSError includes TimeoutError
        logger.warning("Health check: database unreachable: %r", error)
        raise api_error(
            status.HTTP_503_SERVICE_UNAVAILABLE, "health_database_unavailable"
        ) from error
    return HealthResponse(status="ok")
