"""Imports every model so Alembic sees the full metadata."""

from kapok.activity.models import ActivityEvent
from kapok.allocations.models import Allocation
from kapok.auth.models import UserSession
from kapok.billing.models import BilledPeriod
from kapok.capacity.models import Absence, WorkSchedule
from kapok.categories.models import Category
from kapok.comments.models import Comment, CommentReaction
from kapok.costs.models import CostRate
from kapok.customers.models import Customer
from kapok.db.base import Base
from kapok.feedback.models import FeedbackItem
from kapok.files.models import StoredFile
from kapok.github.models import GithubLink
from kapok.google_calendar.models import AbsenceCalendarEvent, CalendarConnection
from kapok.notifications.models import Notification
from kapok.oauth.models import OAuthClient, OAuthCode
from kapok.project_notes.models import ProjectNote
from kapok.projects.models import Project, project_owners
from kapok.tasks.models import Task, task_assignees
from kapok.time_entries.models import TimeEntry
from kapok.tokens.models import ApiToken
from kapok.users.models import User
from kapok.views.models import FavoriteTask, SavedView

__all__ = [
    "Absence",
    "AbsenceCalendarEvent",
    "ActivityEvent",
    "Allocation",
    "ApiToken",
    "Base",
    "BilledPeriod",
    "CalendarConnection",
    "Category",
    "Comment",
    "CommentReaction",
    "CostRate",
    "Customer",
    "FavoriteTask",
    "FeedbackItem",
    "GithubLink",
    "Notification",
    "OAuthClient",
    "OAuthCode",
    "Project",
    "ProjectNote",
    "SavedView",
    "StoredFile",
    "Task",
    "TimeEntry",
    "User",
    "UserSession",
    "WorkSchedule",
    "project_owners",
    "task_assignees",
]
