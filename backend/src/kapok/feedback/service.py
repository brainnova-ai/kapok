import uuid

from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.customers.models import Customer
from kapok.feedback.models import FeedbackItem
from kapok.feedback.schemas import FeedbackCreate
from kapok.projects import service as projects
from kapok.projects.models import Project, not_template
from kapok.projects.schemas import ProjectCreate
from kapok.tasks import service as tasks
from kapok.tasks.models import Task
from kapok.tasks.schemas import TaskCreate
from kapok.users.models import User

# Feedback is internal work: a project that isn't billable, found by its name under any
# customer (move it to your own); the first feedback creates it under this customer.
FEEDBACK_CUSTOMER = "kapok"
FEEDBACK_PROJECT = "kapok Feedback"


def _select_feedback() -> Select[FeedbackItem]:
    """Feedback with what the list shows: who gave it, and its task's key, status and
    assignees."""
    return select(FeedbackItem).options(
        joinedload(FeedbackItem.task).joinedload(Task.project),
        joinedload(FeedbackItem.task).selectinload(Task.assignees),
        joinedload(FeedbackItem.created_by),
    )


async def list_feedback(session: AsyncSession) -> list[FeedbackItem]:
    """All feedback, newest first."""
    # The id (UUIDv7) decides within one moment, such as one transaction.
    query = _select_feedback().order_by(FeedbackItem.created_at.desc(), FeedbackItem.id.desc())
    return list(await session.scalars(query))


async def create_feedback(session: AsyncSession, data: FeedbackCreate, user: User) -> FeedbackItem:
    """The feedback and its task, in one transaction."""
    project = await feedback_project(session)
    task = await tasks.add_task(
        session,
        TaskCreate(project_id=project.id, title=data.title, description_md=data.description_md),
        user,
    )
    item = FeedbackItem(
        task_id=task.id,
        kind=data.kind,
        page_path=data.page_path,
        element_key=data.element_key or None,
        element_label=data.element_label or None,
        created_by_id=user.id,
    )
    session.add(item)
    await session.commit()
    return await _get_feedback(session, item.id)


async def feedback_project(session: AsyncSession) -> Project:
    """The project feedback goes to, found by its name (the oldest, should there be
    several); the first feedback creates it, and the customer "kapok" if needed."""
    project = await session.scalar(
        select(Project)
        .where(not_template(), func.lower(Project.name) == FEEDBACK_PROJECT.lower())
        .order_by(Project.created_at, Project.id)
        .limit(1)
    )
    if project is not None:
        return project
    customer = await session.scalar(
        select(Customer).where(func.lower(Customer.name) == FEEDBACK_CUSTOMER.lower())
    )
    if customer is None:
        customer = Customer(name=FEEDBACK_CUSTOMER)
        session.add(customer)
        await session.flush()
    return await projects.add_project(
        session,
        ProjectCreate(customer_id=customer.id, name=FEEDBACK_PROJECT, billable_default=False),
    )


async def _get_feedback(session: AsyncSession, feedback_id: uuid.UUID) -> FeedbackItem:
    query = _select_feedback().where(FeedbackItem.id == feedback_id)
    item = await session.scalar(query.execution_options(populate_existing=True))
    assert item is not None  # just committed
    return item
