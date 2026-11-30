from enum import StrEnum


class NotificationKind(StrEnum):
    """What a notification is about. Its own module: users store the kinds they switched
    off, and the notification model itself depends on users."""

    MENTION = "mention"
    ASSIGNED = "assigned"
    STATUS = "status"
    COMMENT = "comment"
    # Someone reacted to your chat message (thumbs up, ...).
    REACTION = "reaction"
    DUE_SOON = "due_soon"
    OVERDUE = "overdue"
    # A project's budget is 80 % used, or used up.
    BUDGET = "budget"
    # The coming week's plan has conflicts: your own over-planned week, and for admins
    # how many there are in all.
    PLAN_CONFLICTS = "plan_conflicts"
    # The last open blocker of a task you're assigned to is finished: you can start.
    UNBLOCKED = "unblocked"
