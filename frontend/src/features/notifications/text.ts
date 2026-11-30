import type { TFunction } from "i18next"

import type {
  NotificationBudget,
  NotificationPlan,
  NotificationRead,
} from "@/api/generated/model"
import { REACTIONS } from "@/features/comments/reactions"
import { loadLabel } from "@/features/planning/planning"
import { statusLabel } from "@/features/tasks/status"
import { addDays, endOfWeek, isoWeek, today } from "@/lib/dates"
import {
  formatDate,
  formatDateRange,
  formatDayMonth,
  formatDuration,
  formatMonth,
  formatPercent,
  parseIsoDate,
} from "@/lib/format"

/** One line about what happened, e.g. "Anna hat dir ACME-42 zugewiesen". */
export function notificationText(
  t: TFunction,
  notification: NotificationRead,
  now = new Date(),
): string {
  const name = notification.actor?.name ?? ""
  const key = notification.task?.key ?? ""
  const project = notification.project?.name ?? ""
  // Every branch calls t() with a literal key, so i18next-cli sees them all.
  switch (notification.kind) {
    case "mention":
      return notification.task
        ? t("notifications.text.mention", { name, key })
        : t("notifications.text.mentionChat", { name, project })
    case "assigned":
      return t("notifications.text.assigned", { name, key })
    case "status":
      return notification.status
        ? t("notifications.text.status", {
            name,
            key,
            status: statusLabel(t, notification.status),
          })
        : t("notifications.text.statusUnknown", { name, key })
    case "comment":
      return notification.task
        ? t("notifications.text.comment", { name, key })
        : t("notifications.text.commentChat", { name, project })
    case "reaction": {
      const emoji = notification.reaction
        ? REACTIONS[notification.reaction]
        : ""
      return notification.task
        ? t("notifications.text.reaction", { name, key, emoji })
        : t("notifications.text.reactionChat", { name, project, emoji })
    }
    case "due_soon": {
      const due = notification.due_date
      if (due === today(now)) return t("notifications.text.dueToday", { key })
      if (due === today(addDays(now, 1)))
        return t("notifications.text.dueTomorrow", { key })
      return t("notifications.text.dueOn", {
        key,
        date: due ? formatDate(due) : "",
      })
    }
    case "overdue": {
      const due = notification.due_date
      if (due === today(addDays(now, -1)))
        return t("notifications.text.overdueYesterday", { key })
      return t("notifications.text.overdueSince", {
        key,
        date: due ? formatDate(due) : "",
      })
    }
    case "budget": {
      const threshold = notification.budget?.threshold ?? 100
      return threshold >= 100
        ? t("notifications.text.budgetUsedUp", { project })
        : t("notifications.text.budgetNear", {
            project,
            percent: formatPercent(threshold / 100),
          })
    }
    case "unblocked":
      return t("notifications.text.unblocked", { key })
    case "plan_conflicts":
      return notification.plan ? planText(t, notification.plan) : ""
  }
}

/** "KW 44: Du bist mit 52:00 / 40:00 h verplant", "KW 44: 3 Konflikte im Plan", or
 *  both for an admin whose own week is over-planned too. */
function planText(t: TFunction, plan: NotificationPlan): string {
  const week = t("timesheet.week", { number: isoWeek(plan.week) })
  const count = plan.conflict_count
  if (plan.planned_minutes === null || plan.capacity_minutes === null) {
    return t("notifications.text.planAll", { week, count: count ?? 0 })
  }
  const load = loadLabel(plan.planned_minutes, plan.capacity_minutes)
  return count === null
    ? t("notifications.text.planOwn", { week, load })
    : t("notifications.text.planOwnAndAll", { week, load, count })
}

/** The second line: the task's title, the budget's forecast (or the project's name),
 *  the plan's week, or that it was in the project chat. */
export function notificationContext(
  t: TFunction,
  notification: NotificationRead,
): string {
  const { task, project, budget, plan } = notification
  if (task) return task.title
  if (budget) return budgetForecast(t, budget) ?? project?.name ?? ""
  if (plan) {
    const range = formatDateRange(plan.week, endOfWeek(parseIsoDate(plan.week)))
    return t("notifications.planWeek", { range })
  }
  return t("notifications.projectChat")
}

/** Where the current pace takes the budget, as in the project's header: when a total
 *  one runs out, a monthly one's likely usage by the month's end. */
function budgetForecast(
  t: TFunction,
  budget: NotificationBudget,
): string | null {
  if (budget.month !== null) {
    if (budget.forecast_minutes === null) return null
    const values = {
      forecast: formatDuration(budget.forecast_minutes),
      budget: formatDuration(budget.budget_minutes),
      month: formatMonth(budget.month),
    }
    return budget.runs_out_on === null
      ? t("projects.forecast.month", values)
      : t("projects.forecast.monthRunsOut", {
          ...values,
          date: formatDayMonth(budget.runs_out_on),
        })
  }
  return budget.runs_out_on === null
    ? null
    : t("projects.forecast.total", { date: formatDate(budget.runs_out_on) })
}
