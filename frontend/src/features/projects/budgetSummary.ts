import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"

import type { ProjectRead } from "@/api/generated/model"
import { usageLevel } from "@/features/time/usage"
import {
  formatDayMonth,
  formatDuration,
  formatEuro,
  formatMonth,
} from "@/lib/format"

import { forecastTexts } from "./BudgetForecast"
import { forecastWarns } from "./forecast"

type Level = "ok" | "warn" | "over"

export interface BudgetSummary {
  level: Level
  /** How much of the budget is used, in whole percent; over 100 once it's exceeded. */
  percent: number
  /** What's left or how much over, e.g. "noch 38:00 h" or "um 51:35 h überschritten". */
  text: string
  /** The full numbers, e.g. "1:00 h von 40:00 h · 140,00 €", then the forecast from the
   *  pace, if there is one. */
  details: string[]
}

/** The used share of a budget in whole percent, rounded, but never 100 % unless it's
 *  exactly used up, so it doesn't contradict the text next to it: at most 99 % under the
 *  budget (2,995 of 3,000 minutes, 0:05 h left), at least 101 % over it (3,001). A budget
 *  of 0 counts as full. */
export function budgetPercent(used: number, budget: number): number {
  if (budget === 0) return 100
  const percent = Math.round((used / budget) * 100)
  if (used < budget) return Math.min(percent, 99)
  if (used > budget) return Math.max(percent, 101)
  return 100
}

/** The project's budget and what's left of it. Null for templates and projects without
 *  a budget. */
export function useBudgetSummary(project: ProjectRead): BudgetSummary | null {
  const { t } = useTranslation()
  const budget = project.budget_minutes
  if (project.is_template || budget === null) return null
  const values = {
    used: formatDuration(project.budget_used_minutes),
    budget: formatDuration(budget),
    value: formatEuro(project.budget_used_value_cents),
  }
  return {
    ...budgetSummary(project, budget, t),
    percent: budgetPercent(project.budget_used_minutes, budget),
    details: [
      project.budget_month !== null
        ? t("projects.budget.usedMonth", {
            ...values,
            month: formatMonth(project.budget_month),
          })
        : t("projects.budget.used", values),
      forecastTexts(project, t)?.full,
    ].filter((detail) => detail !== undefined),
  }
}

/** What's left of a budget, in one sentence, most urgent first: over it; the pace uses it
 *  up soon (or, monthly, goes over by the month's end); 80 % used; otherwise just what's
 *  left. Only logged time counts, not the tasks' estimates. Exported for tests. */
export function budgetSummary(
  project: ProjectRead,
  budget: number,
  t: TFunction,
  now = new Date(),
): { level: Level; text: string } {
  const month =
    project.budget_month !== null ? formatMonth(project.budget_month) : null
  const used = project.budget_used_minutes
  if (used > budget) {
    const over = formatDuration(used - budget)
    return {
      level: "over",
      text:
        month !== null
          ? t("projects.usage.overMonth", { over, month })
          : t("projects.usage.over", { over }),
    }
  }
  const leftText = formatDuration(budget - used)
  const main =
    month !== null
      ? t("projects.usage.leftMonth", { left: leftText, month })
      : t("projects.usage.left", { left: leftText })
  const withDetail = (detail: string) =>
    t("projects.usage.withDetail", { main, detail })

  if (forecastWarns(project, now)) {
    const runsOut = project.budget_runs_out_on
    const forecast = project.budget_forecast_minutes
    return {
      level: "warn",
      text:
        runsOut !== null
          ? withDetail(
              t("projects.usage.runsOut", { date: formatDayMonth(runsOut) }),
            )
          : forecast !== null
            ? withDetail(
                t("projects.usage.forecast", {
                  forecast: formatDuration(forecast),
                }),
              )
            : main,
    }
  }
  return {
    level: usageLevel(used, budget) === "near" ? "warn" : "ok",
    text: main,
  }
}
