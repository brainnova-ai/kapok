import uuid
from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    Column,
    ColumnElement,
    Enum,
    ForeignKey,
    Index,
    String,
    Table,
    Uuid,
    false,
    func,
    literal,
    text,
    true,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column, query_expression, relationship

from kapok.customers.models import Customer
from kapok.dates import local_date
from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.projects.budget import BudgetForecast, BudgetPeriod, budget_forecast
from kapok.users.models import User, enum_values


class ProjectColor(StrEnum):
    """Names, not hex values: the frontend maps them onto theme tokens (light and dark).

    Six hues that stay apart for colorblind readers in every pairing (checked with the
    dataviz palette validator); more would start to look alike.
    """

    TEAL = "teal"
    ORANGE = "orange"
    MINT = "mint"
    BLUE = "blue"
    BERRY = "berry"
    VIOLET = "violet"


# Who is responsible for a project (one or more people); a label, no extra rights.
project_owners = Table(
    "project_owners",
    Base.metadata,
    Column("project_id", Uuid(), ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
    Column("user_id", Uuid(), ForeignKey("users.id"), primary_key=True, index=True),
)


class Project(IdMixin, TimestampMixin, Base):
    __tablename__ = "projects"

    # Empty only for templates. active_history: billing/guard.py checks both customers'
    # locked months on a move.
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("customers.id"), index=True, active_history=True
    )
    # A template: built like a project, copied into new projects ("Vorlage"). Hidden from
    # project lists, reports and My Work; no time can be logged on its tasks.
    is_template: Mapped[bool] = mapped_column(default=False, server_default=false())
    name: Mapped[str] = mapped_column(String(200))
    # Prefix of readable task ids (ACME-42). Fixed after creation so those ids stay valid.
    key: Mapped[str] = mapped_column(String(10), unique=True)
    color: Mapped[ProjectColor] = mapped_column(
        Enum(ProjectColor, name="project_color", values_callable=enum_values)
    )
    # Tasks without their own billable flag inherit this.
    billable_default: Mapped[bool] = mapped_column(default=True, server_default=true())
    # EUR cents; falls back to the customer's default rate when empty.
    hourly_rate_cents: Mapped[int | None]
    budget_minutes: Mapped[int | None]
    budget_period: Mapped[BudgetPeriod] = mapped_column(
        Enum(BudgetPeriod, name="budget_period", values_callable=enum_values),
        default=BudgetPeriod.TOTAL,
        server_default=BudgetPeriod.TOTAL.value,
    )
    # GitHub repositories ("owner/name", lower case) whose new issues become tasks here
    # (github/issues.py; one shared by several projects: those naming the project's key).
    github_repos: Mapped[list[str]] = mapped_column(
        ARRAY(String(200)), default=list, server_default="{}"
    )
    # The number the next task gets; handed out atomically in tasks.service.
    next_task_number: Mapped[int] = mapped_column(default=1, server_default="1")
    archived_at: Mapped[datetime | None]

    customer: Mapped[Customer | None] = relationship(lazy="raise_on_sql")
    owners: Mapped[list[User]] = relationship(
        secondary=project_owners, order_by=User.name, lazy="raise_on_sql"
    )
    # Filled in by the project queries (see tasks/totals.py; tasks import this module).
    estimate_minutes: Mapped[int | None] = query_expression()
    logged_minutes: Mapped[int] = query_expression(literal(0))
    # Time against the budget: all of it, or this month's for a monthly budget.
    budget_used_minutes: Mapped[int] = query_expression(literal(0))
    budget_used_value_cents: Mapped[int] = query_expression(literal(0))
    # The month those count, for a monthly budget (its first day); empty for a total one.
    budget_month: Mapped[date | None] = query_expression()
    # Time against the budget in the forecast's window (the pace, see budget.py).
    budget_recent_minutes: Mapped[int] = query_expression(literal(0))
    # The day those were counted for: the forecast starts from it, not from the moment
    # the project is read (which may be the next day already).
    budget_counted_on: Mapped[date | None] = query_expression()

    __table_args__ = (
        CheckConstraint("key ~ '^[A-Z][A-Z0-9]{1,9}$'", name="key_format"),
        CheckConstraint("hourly_rate_cents >= 0", name="rate_not_negative"),
        CheckConstraint("budget_minutes >= 0", name="budget_not_negative"),
        CheckConstraint("is_template OR customer_id IS NOT NULL", name="customer_required"),
        # Two customers may each have a "Website" project, one customer only one.
        Index("uq_projects_customer_name_lower", customer_id, func.lower(name), unique=True),
        # Templates have no customer, so their names are unique among themselves.
        Index(
            "uq_projects_template_name_lower",
            func.lower(name),
            unique=True,
            postgresql_where=text("is_template"),
        ),
    )

    @property
    def effective_hourly_rate_cents(self) -> int | None:
        if self.hourly_rate_cents is not None or self.customer is None:
            return self.hourly_rate_cents
        return self.customer.default_hourly_rate_cents

    def _budget_forecast(self) -> BudgetForecast:
        """Where the current pace takes the budget; nothing for an archived project, which
        isn't worked on any more, nor without the project queries' budget expressions."""
        if self.archived_at is not None or self.budget_counted_on is None:
            return BudgetForecast()
        return budget_forecast(
            self.budget_minutes,
            self.budget_period,
            used=self.budget_used_minutes,
            recent=self.budget_recent_minutes,
            today=self.budget_counted_on,
            created=local_date(self.created_at),
        )

    @property
    def budget_runs_out_on(self) -> date | None:
        return self._budget_forecast().runs_out_on

    @property
    def budget_forecast_minutes(self) -> int | None:
        return self._budget_forecast().forecast_minutes


def not_template() -> ColumnElement[bool]:
    """For every query across projects: templates are only copied from, so they stay out of
    project lists, reports, search and color picking."""
    return Project.is_template.is_(False)
