"""API errors carry a machine-readable code; the frontend translates it."""

import psycopg
from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError


class ErrorDetail(BaseModel):
    code: str


class ErrorResponse(BaseModel):
    detail: ErrorDetail


def api_error(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code, detail=ErrorDetail(code=code).model_dump())


def error_responses(*status_codes: int) -> dict[int | str, dict[str, object]]:
    """OpenAPI docs for error responses, so the generated client knows their shape."""
    return {status: {"model": ErrorResponse} for status in status_codes}


def violated_constraint(error: IntegrityError) -> str:
    """The name of the constraint or unique index that `error` violated (empty if unknown)."""
    if isinstance(error.orig, psycopg.Error):
        return error.orig.diag.constraint_name or ""
    return ""
