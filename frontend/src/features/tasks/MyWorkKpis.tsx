import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

import { useGetCapacity } from "@/api/generated/capacity/capacity"
import { useListTasks } from "@/api/generated/tasks/tasks"
import { useListTimeEntries } from "@/api/generated/time-entries/time-entries"
import { Hint } from "@/components/Hint"
import { Kpi } from "@/components/Kpi"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { usagePercent } from "@/features/time/usage"
import { endOfWeek, startOfWeek, today } from "@/lib/dates"
import { formatDayMonth, formatDuration, formatWeekday } from "@/lib/format"

import { toListParams } from "./filters"
import { dueSummary, loggedMinutes } from "./myWorkStats"

/** My day at a glance, above My work's tasks: time logged today and this week, and what's
 *  overdue or due next. Counts all my open tasks, whatever the filters below show. */
export function MyWorkKpis({ meId }: { meId: string }) {
  const { t } = useTranslation()
  const day = today()
  // Same query as the unfiltered list below, so it usually comes from the cache.
  const tasks = useListTasks(
    toListParams({ assignee: "me" }, { meId, defaultStatus: "open" }),
  )
  const entries = useListTimeEntries({
    user_id: [meId],
    date_from: day,
    date_to: day,
  })
  const capacity = useGetCapacity({
    user_id: meId,
    date_from: startOfWeek(),
    date_to: endOfWeek(),
  })

  if (tasks.isPending || entries.isPending || capacity.isPending) {
    return (
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-22 rounded-xl" />
        ))}
      </div>
    )
  }
  // The task list below has its own error state; the figures just step aside.
  if (tasks.isError || entries.isError || capacity.isError) return null

  const logged = loggedMinutes(entries.data)
  const week = capacity.data
  const due = dueSummary(tasks.data)

  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
      <Kpi
        label={t("myWork.kpi.today")}
        value={formatDuration(logged.total)}
        note={
          logged.total > 0
            ? t("myWork.kpi.todayBillable", {
                duration: formatDuration(logged.billable),
              })
            : undefined
        }
      />
      {week.has_schedule ? (
        <Kpi
          label={t("myWork.kpi.week")}
          value={formatDuration(week.logged_minutes)}
          // The target as a note, so the value fits two tiles side by side on phones.
          note={t("myWork.kpi.weekTarget", {
            target: formatDuration(week.capacity_minutes),
          })}
        >
          <Progress
            value={usagePercent(week.logged_minutes, week.capacity_minutes)}
            aria-label={t("myWork.kpi.week")}
            className="mt-1"
          />
        </Kpi>
      ) : (
        <Kpi
          label={t("myWork.kpi.week")}
          value={formatDuration(week.logged_minutes)}
          note={
            <Link to="/team" className="hover:underline">
              {t("myWork.kpi.noSchedule")}
            </Link>
          }
        />
      )}
      <Kpi
        label={t("myWork.kpi.overdue")}
        value={String(due.overdue)}
        valueClassName={due.overdue > 0 ? "text-destructive" : undefined}
        note={
          due.oldestOverdue
            ? t("myWork.kpi.overdueSince", {
                date: formatDayMonth(due.oldestOverdue),
              })
            : t("myWork.kpi.overdueNone")
        }
      />
      <Kpi
        label={t("myWork.kpi.nextDue")}
        value={
          due.next?.due_date
            ? `${formatWeekday(due.next.due_date)}, ${formatDayMonth(due.next.due_date)}`
            : "–"
        }
        note={
          due.next ? (
            <Hint label={due.next.title} whenCut>
              <Link
                to="/tasks/$taskKey"
                params={{ taskKey: due.next.key }}
                className="hover:underline"
              >
                {due.next.title}
              </Link>
            </Hint>
          ) : (
            t("myWork.kpi.nextDueNone")
          )
        }
      />
    </div>
  )
}
