import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { LockIcon, TriangleAlertIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useListBilledPeriods } from "@/api/generated/billing/billing"
import type { TimeReport, TimeTotals } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { SortableTableHead } from "@/components/SortableTableHead"
import { TruncatedText } from "@/components/TruncatedText"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ProjectDot } from "@/features/projects/color"
import { UserAvatar } from "@/features/tasks/Assignees"
import { UsageBar } from "@/features/time/UsageBar"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { isoWeek } from "@/lib/dates"
import {
  formatDayMonth,
  formatDuration,
  formatEuro,
  formatMonthYear,
  formatPercent,
} from "@/lib/format"
import { type Sorting, useTableSort } from "@/lib/useTableSort"

import { BillingCell } from "./BillingCell"
import {
  hasCosts,
  type MarginGaps,
  margin,
  marginGaps,
  marginTone,
} from "./margin"
import type { BillingMonth } from "./reportFilters"

/** The totals' columns a table can sort by. */
export const TOTALS_SORT_KEYS = [
  "hours",
  "billable",
  "value",
  "cost",
  "margin",
  "marginShare",
] as const
export type TotalsSortKey = (typeof TOTALS_SORT_KEYS)[number]

export function totalsSortValue(
  totals: TimeTotals,
  key: TotalsSortKey,
): number | null {
  switch (key) {
    case "hours":
      return totals.total_minutes
    case "billable":
      return totals.billable_minutes
    case "value":
      return totals.billable_value_cents
    case "cost":
      return totals.cost_cents ?? null
    case "margin":
      return margin(totals)?.cents ?? null
    case "marginShare":
      return margin(totals)?.ratio ?? null
  }
}

/** `costs`: the cost and margin columns (admins; the report then has cost figures).
 *  `sorting`: the table's sort, to sort by these columns too. */
export function TotalsHead<K extends string>({
  costs = false,
  sorting,
}: {
  costs?: boolean
  sorting: Sorting<K | TotalsSortKey>
}) {
  const { t } = useTranslation()
  const column = (key: TotalsSortKey, className: string, text: string) => (
    <SortableTableHead column={key} {...sorting} className={className}>
      {text}
    </SortableTableHead>
  )
  return (
    <>
      {column("hours", "w-24 text-right", t("reports.hours"))}
      {column("billable", "w-28 text-right", t("reports.billable"))}
      {column("value", "w-32 text-right", t("reports.value"))}
      {costs && (
        <>
          {column("cost", "w-28 text-right", t("costs.cost"))}
          {column("margin", "w-28 text-right", t("costs.margin"))}
          {column("marginShare", "w-24 text-right", t("costs.marginShare"))}
        </>
      )}
    </>
  )
}

export function TotalsCells({
  totals,
  costs = false,
}: {
  totals: TimeTotals
  costs?: boolean
}) {
  const { t } = useTranslation()
  const result = margin(totals)
  const gaps = marginGaps(totals)
  const tone = marginTone(result)
  return (
    <>
      <TableCell className="text-right font-mono">
        {formatDuration(totals.total_minutes)}
      </TableCell>
      <TableCell className="text-right font-mono">
        {formatDuration(totals.billable_minutes)}
      </TableCell>
      <TableCell className="text-right font-mono">
        {formatEuro(totals.billable_value_cents)}
        {totals.unrated_billable_minutes > 0 && (
          <Hint label={t("reports.unratedHint")}>
            <span className="text-muted-foreground block text-xs">
              {t("reports.unrated", {
                duration: formatDuration(totals.unrated_billable_minutes),
              })}
            </span>
          </Hint>
        )}
      </TableCell>
      {costs && (
        <>
          <TableCell className="text-right font-mono">
            {totals.cost_cents == null ? "–" : formatEuro(totals.cost_cents)}
          </TableCell>
          <TableCell className={cn("text-right font-mono", tone)}>
            <span className="inline-flex items-center justify-end gap-1">
              {gaps && <MarginGapsIndicator gaps={gaps} />}
              {result ? formatEuro(result.cents) : "–"}
            </span>
          </TableCell>
          <TableCell className={cn("text-right font-mono", tone)}>
            {result?.ratio == null ? "–" : formatPercent(result.ratio)}
          </TableCell>
        </>
      )}
    </>
  )
}

/** Marks a margin that leaves hours out: hours without an internal rate (missing cost,
 *  the margin is too high) and billable hours without a rate (missing revenue, too low). */
function MarginGapsIndicator({ gaps }: { gaps: MarginGaps }) {
  const { t } = useTranslation()
  const title = t("reports.marginIncomplete")
  const lines = [
    gaps.uncostedMinutes > 0 &&
      t("costs.uncosted", { duration: formatDuration(gaps.uncostedMinutes) }),
    gaps.unratedMinutes > 0 &&
      t("reports.marginUnrated", {
        duration: formatDuration(gaps.unratedMinutes),
      }),
  ].filter((line) => line !== false)
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={`${title}: ${lines.join(", ")}`}
            className="text-cta-hover inline-flex shrink-0"
          />
        }
      >
        <TriangleAlertIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent className="flex max-w-64 flex-col items-start gap-0.5">
        <span className="font-medium">{title}</span>
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

const PROJECT_SORT_KEYS = [
  "project",
  "customer",
  ...TOTALS_SORT_KEYS,
  "budget",
  "estimate",
] as const
type ProjectRow = TimeReport["by_project"][number]

function projectSortValue(
  row: ProjectRow,
  key: (typeof PROJECT_SORT_KEYS)[number],
): string | number | null {
  switch (key) {
    case "project":
      return row.project.name
    case "customer":
      return row.customer.name
    // How much of it is used, so the ones running out come together.
    case "budget":
      return row.budget_minutes
        ? row.budget_used_minutes / row.budget_minutes
        : null
    case "estimate":
      return row.estimate_minutes
        ? row.logged_minutes / row.estimate_minutes
        : null
    default:
      return totalsSortValue(row, key)
  }
}

export function ProjectTable({ report }: { report: TimeReport }) {
  const { t } = useTranslation()
  const costs = hasCosts(report.totals)
  const { sorting, sorted } = useTableSort(
    "kapok.report-projects-sort",
    PROJECT_SORT_KEYS,
    projectSortValue,
  )
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <SortableTableHead column="project" {...sorting}>
            {t("reports.project")}
          </SortableTableHead>
          <SortableTableHead column="customer" {...sorting}>
            {t("reports.customer")}
          </SortableTableHead>
          <TotalsHead costs={costs} sorting={sorting} />
          <SortableTableHead column="budget" {...sorting} className="w-48">
            {t("reports.budget")}
          </SortableTableHead>
          <SortableTableHead column="estimate" {...sorting} className="w-48">
            {t("reports.estimate")}
          </SortableTableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted(report.by_project).map((row) => {
          const budget = row.budget_minutes
          const estimate = row.estimate_minutes
          return (
            <TableRow key={row.project.id}>
              <TableCell>
                <Link
                  to="/projects/$projectKey"
                  params={{ projectKey: row.project.key }}
                  className="flex max-w-64 min-w-0 items-center gap-2 hover:underline"
                >
                  <ProjectDot color={row.project.color} />
                  <TruncatedText text={row.project.name} />
                </Link>
              </TableCell>
              <TableCell className="text-muted-foreground max-w-48">
                <TruncatedText text={row.customer.name} />
              </TableCell>
              <TotalsCells totals={row} costs={costs} />
              <TableCell>
                {budget === null ? (
                  <span className="text-muted-foreground text-xs">
                    {t("reports.noBudget")}
                  </span>
                ) : (
                  <UsageBar
                    used={row.budget_used_minutes}
                    planned={budget}
                    text={
                      row.budget_month === null
                        ? t("reports.budgetUsed", {
                            used: formatDuration(row.budget_used_minutes),
                            budget: formatDuration(budget),
                          })
                        : t("reports.budgetUsedMonth", {
                            used: formatDuration(row.budget_used_minutes),
                            budget: formatDuration(budget),
                            month: formatMonthYear(row.budget_month),
                          })
                    }
                    label={t("reports.budget")}
                    overLabel={t("reports.overBudget")}
                    color={row.project.color}
                  />
                )}
              </TableCell>
              <TableCell>
                {estimate === null ? (
                  <span className="text-muted-foreground text-xs">
                    {t("reports.noEstimate")}
                  </span>
                ) : (
                  <UsageBar
                    used={row.logged_minutes}
                    planned={estimate}
                    text={t("reports.estimateUsed", {
                      used: formatDuration(row.logged_minutes),
                      estimate: formatDuration(estimate),
                    })}
                    label={t("reports.estimate")}
                    overLabel={t("reports.overEstimate")}
                    color={row.project.color}
                  />
                )}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

const CUSTOMER_SORT_KEYS = ["customer", ...TOTALS_SORT_KEYS] as const

function customerSortValue(
  row: TimeReport["by_customer"][number],
  key: (typeof CUSTOMER_SORT_KEYS)[number],
): string | number | null {
  return key === "customer" ? row.customer.name : totalsSortValue(row, key)
}

/** Hours per customer. For a single month, also whether it's invoiced (and locked);
 *  admins mark it here. */
export function CustomerTable({
  report,
  billing,
}: {
  report: TimeReport
  /** The month shown, or null for any other range. */
  billing: BillingMonth | null
}) {
  const { t } = useTranslation()
  const { isAdmin } = useIsAdmin()
  const costs = hasCosts(report.totals)
  const month = billing?.month ?? ""
  const periods = useListBilledPeriods(
    { date_from: month, date_to: month },
    { query: { enabled: billing !== null } },
  )
  const byCustomer = new Map(
    (periods.data ?? []).map((period) => [period.customer.id, period]),
  )
  const { sorting, sorted } = useTableSort(
    "kapok.report-customers-sort",
    CUSTOMER_SORT_KEYS,
    customerSortValue,
  )

  return (
    <>
      {billing === null && (
        <p className="text-muted-foreground flex items-center gap-1.5 px-2 py-2 text-xs">
          <LockIcon className="size-3" />
          {t("billing.chooseMonth")}
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <SortableTableHead column="customer" {...sorting}>
              {t("reports.customer")}
            </SortableTableHead>
            <TotalsHead costs={costs} sorting={sorting} />
            {billing !== null && <TableHead>{t("billing.column")}</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted(report.by_customer).map((row) => (
            <TableRow key={row.customer.id}>
              <TableCell>{row.customer.name}</TableCell>
              <TotalsCells totals={row} costs={costs} />
              {billing !== null && (
                <TableCell>
                  <BillingCell
                    customer={row.customer}
                    billing={billing}
                    period={byCustomer.get(row.customer.id)}
                    isAdmin={isAdmin}
                  />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  )
}

const PERSON_SORT_KEYS = ["person", ...TOTALS_SORT_KEYS] as const

function personSortValue(
  row: TimeReport["by_user"][number],
  key: (typeof PERSON_SORT_KEYS)[number],
): string | number | null {
  return key === "person" ? row.user.name : totalsSortValue(row, key)
}

/** Hours per person and week (Monday dates), billable hours underneath. */
export function PersonWeekTable({ report }: { report: TimeReport }) {
  const { t } = useTranslation()
  const costs = hasCosts(report.totals)
  const weeks = [
    ...new Set(report.by_user_week.map((row) => row.week_start)),
  ].sort()
  const cell = new Map(
    report.by_user_week.map((row) => [`${row.user_id}|${row.week_start}`, row]),
  )
  const { sorting, sorted } = useTableSort(
    "kapok.report-people-sort",
    PERSON_SORT_KEYS,
    personSortValue,
  )

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <SortableTableHead column="person" {...sorting}>
            {t("reports.person")}
          </SortableTableHead>
          {weeks.map((week) => (
            <TableHead key={week} className="w-24 text-right">
              <span className="inline-flex flex-col items-end leading-tight">
                <span>{t("timesheet.week", { number: isoWeek(week) })}</span>
                <span className="text-muted-foreground font-mono text-xs font-normal">
                  {formatDayMonth(week)}
                </span>
              </span>
            </TableHead>
          ))}
          <TotalsHead costs={costs} sorting={sorting} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted(report.by_user).map((row) => (
          <TableRow key={row.user.id}>
            <TableCell>
              <Link
                to="/timesheet"
                search={{ user: row.user.id, week: weeks[0] }}
                className="flex items-center gap-2 hover:underline"
              >
                <UserAvatar user={row.user} className="size-5" />
                {row.user.name}
              </Link>
            </TableCell>
            {weeks.map((week) => {
              const minutes = cell.get(`${row.user.id}|${week}`)
              return (
                <TableCell key={week} className="text-right font-mono">
                  {minutes ? (
                    <>
                      {formatDuration(minutes.total_minutes)}
                      <span className="text-muted-foreground block text-xs">
                        {formatDuration(minutes.billable_minutes)}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">–</span>
                  )}
                </TableCell>
              )
            })}
            <TotalsCells totals={row} costs={costs} />
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
