from enum import StrEnum

from pydantic import BaseModel


class RateScope(StrEnum):
    # Only time saved without a rate (e.g. imported before the customer had one).
    UNRATED = "unrated"
    # All time whose rate differs, in months not invoiced yet.
    OPEN = "open"


class RateApply(BaseModel):
    """`dry_run`: only count what would change, for asking first."""

    scope: RateScope
    dry_run: bool = False


class RateApplied(BaseModel):
    """What changed (or, in a dry run, would): entries and their minutes; and the entries
    in the scope left as they are because their month is invoiced (locked)."""

    entries: int
    minutes: int
    locked_entries: int
