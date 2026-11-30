import { keepPreviousData } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import type { GetTaskTimeReportParams, TaskTime } from "@/api/generated/model"
import { useGetTaskTimeReport } from "@/api/generated/reports/reports"
import { Hint } from "@/components/Hint"
import { SortableTableHead } from "@/components/SortableTableHead"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ProjectDot } from "@/features/projects/color"
import { AssigneeAvatars, UserAvatar } from "@/features/tasks/Assignees"
import { StatusIcon, statusLabel } from "@/features/tasks/status"
import { UsageBar } from "@/features/time/UsageBar"
import { formatDate, formatDuration } from "@/lib/format"
import { useTableSort } from "@/lib/useTableSort"

import {
  TOTALS_SORT_KEYS,
  TotalsCells,
  TotalsHead,
  totalsSortValue,
} from "./ReportTables"

/** The tasks worked on in the report's range, most time first. Loads its own data, so
 *  only once the tab is opened. */
export function TaskTimeTable({ params }: { params: GetTaskTimeReportParams }) {
  const { t } = useTranslation()
  // Keeps the current rows on screen while a filter change loads.
  const report = useGetTaskTimeReport(params, {
    query: { placeholderData: keepPreviousData },
  })

  if (report.isPending) {
    return (
      <div className="flex flex-col gap-2 py-3">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    )
  }
  // A failed refetch (e.g. after a live update) keeps the rows it already has.
  if (report.data === undefined) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t("reports.loadError")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={() => void report.refetch()}>
            {t("actions.retry")}
          </Button>
        </EmptyContent>
      </Empty>
    )
  }
  if (report.data.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t("reports.empty.title")}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  }
  return <TaskTimeRows tasks={report.data} />
}

const SORT_KEYS = [
  "task",
  "project",
  ...TOTALS_SORT_KEYS,
  "estimate",
  "lastWorked",
] as const

function sortValue(
  row: TaskTime,
  key: (typeof SORT_KEYS)[number],
): string | number | null {
  switch (key) {
    case "task":
      return row.task.parent
        ? `${row.task.parent.title} › ${row.task.title}`
        : row.task.title
    case "project":
      return `${row.project.name} · ${row.customer.name}`
    case "estimate":
      return row.estimate_total_minutes
        ? row.logged_total_minutes / row.estimate_total_minutes
        : null
    case "lastWorked":
      return row.last_work_date
    default:
      return totalsSortValue(row, key)
  }
}

/** Rows shown at first; a long range can have hundreds of tasks. */
const FIRST_ROWS = 100

export function TaskTimeRows({ tasks }: { tasks: TaskTime[] }) {
  const { t } = useTranslation()
  const [showAll, setShowAll] = useState(false)
  const { sorting, sorted } = useTableSort(
    "kapok.report-tasks-sort",
    SORT_KEYS,
    sortValue,
  )
  const all = sorted(tasks)
  const shown = showAll ? all : all.slice(0, FIRST_ROWS)
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <SortableTableHead column="task" {...sorting}>
              {t("reports.task")}
            </SortableTableHead>
            <SortableTableHead column="project" {...sorting}>
              {t("reports.project")}
            </SortableTableHead>
            <TableHead className="w-20">{t("reports.tasks.people")}</TableHead>
            <TotalsHead sorting={sorting} />
            <SortableTableHead column="estimate" {...sorting} className="w-36">
              {t("reports.estimate")}
            </SortableTableHead>
            <SortableTableHead
              column="lastWorked"
              {...sorting}
              className="w-32"
            >
              {t("reports.tasks.lastWorked")}
            </SortableTableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row) => (
            <TableRow key={row.task.id}>
              {/* Takes the room left and cuts long titles short. */}
              <TableCell className="w-full max-w-0 min-w-48">
                <span className="flex items-center gap-2">
                  <Hint label={statusLabel(t, row.status)}>
                    <span className="inline-flex">
                      <StatusIcon status={row.status} className="size-3.5" />
                      <span className="sr-only">
                        {statusLabel(t, row.status)}
                      </span>
                    </span>
                  </Hint>
                  <Hint
                    label={
                      row.task.parent
                        ? `${row.task.parent.title} › ${row.task.title}`
                        : row.task.title
                    }
                  >
                    <Link
                      to="/tasks/$taskKey"
                      params={{ taskKey: row.task.key }}
                      className="min-w-0 truncate hover:underline"
                    >
                      {row.task.parent && (
                        <span className="text-muted-foreground">
                          {row.task.parent.title} ›{" "}
                        </span>
                      )}
                      {row.task.title}
                    </Link>
                  </Hint>
                  <span className="text-muted-foreground shrink-0 font-mono text-xs">
                    {row.task.key}
                  </span>
                </span>
              </TableCell>
              <TableCell>
                {/* The customer tells same-named projects apart; cut short when long. */}
                <Hint label={`${row.project.name} · ${row.customer.name}`}>
                  <span className="flex max-w-48 items-center gap-2">
                    <ProjectDot color={row.project.color} />
                    <span className="min-w-0 truncate">
                      {row.project.name}
                      <span className="text-muted-foreground">
                        {" "}
                        · {row.customer.name}
                      </span>
                    </span>
                  </span>
                </Hint>
              </TableCell>
              <TableCell>
                <People people={row.people} />
              </TableCell>
              <TotalsCells totals={row} />
              <TableCell>
                {row.estimate_total_minutes === null ? (
                  <span className="text-muted-foreground text-xs">
                    {t("reports.noEstimate")}
                  </span>
                ) : (
                  <UsageBar
                    used={row.logged_total_minutes}
                    planned={row.estimate_total_minutes}
                    text={t("reports.estimateUsed", {
                      used: formatDuration(row.logged_total_minutes),
                      estimate: formatDuration(row.estimate_total_minutes),
                    })}
                    label={t("reports.estimate")}
                    overLabel={t("reports.overEstimate")}
                    color={row.project.color}
                  />
                )}
              </TableCell>
              <TableCell className="font-mono text-[0.8125rem]">
                {formatDate(row.last_work_date)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {shown.length < tasks.length && (
        <div className="flex justify-center py-2">
          <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
            {t("reports.tasks.showAll", { total: tasks.length })}
          </Button>
        </div>
      )}
    </>
  )
}

/** Who logged the task's time, most first; their hours open on hover or tap. */
function People({ people }: { people: TaskTime["people"] }) {
  const { t } = useTranslation()
  const label = people
    .map((person) =>
      t("reports.tasks.personHours", {
        name: person.user.name,
        duration: formatDuration(person.total_minutes),
      }),
    )
    .join(", ")
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 px-2"
            aria-label={label}
          />
        }
      >
        <AssigneeAvatars users={people.map((person) => person.user)} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-48 gap-1.5">
        {people.map((person) => (
          <span key={person.user.id} className="flex items-center gap-2">
            <UserAvatar user={person.user} className="size-5" />
            <span className="flex-1 truncate">{person.user.name}</span>
            <span className="font-mono text-[0.8125rem]">
              {formatDuration(person.total_minutes)}
            </span>
          </span>
        ))}
      </PopoverContent>
    </Popover>
  )
}
