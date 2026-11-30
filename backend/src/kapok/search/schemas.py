from typing import Literal

from pydantic import BaseModel

from kapok.projects.schemas import CustomerRef, ProjectRef
from kapok.tasks.models import TaskStatus
from kapok.tasks.schemas import TaskRef

type TaskMatch = Literal["key", "title", "description", "comment"]


class TaskHit(BaseModel):
    task: TaskRef
    # A subtask's parent, which tells apart tasks with the same title ("Meetings" under
    # "Vertrieb" and a "Meetings" of its own).
    parent: TaskRef | None
    project: ProjectRef
    status: TaskStatus
    # What matched: the key (ACME-42), the title, the description or a comment.
    matched: TaskMatch
    # The matching part of the description or comment, as plain text.
    snippet: str | None


class ProjectHit(ProjectRef):
    customer: CustomerRef


class SearchResults(BaseModel):
    tasks: list[TaskHit]
    projects: list[ProjectHit]
    customers: list[CustomerRef]
