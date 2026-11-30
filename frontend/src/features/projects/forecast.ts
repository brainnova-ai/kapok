import { differenceInCalendarDays } from "date-fns"

import type { ProjectRead } from "@/api/generated/model"
import { parseIsoDate } from "@/lib/format"

export type BudgetForecastFields = Pick<
  ProjectRead,
  | "budget_minutes"
  | "budget_period"
  | "budget_month"
  | "budget_runs_out_on"
  | "budget_forecast_minutes"
>

/** A total budget running out within this many days needs attention. */
export const RUNS_OUT_SOON_DAYS = 14

/** Whether the forecast (from the backend: the pace of the last 28 days) needs
 *  attention: a total budget runs out within two weeks, or a monthly one is forecast to
 *  go over by the month's end. */
export function forecastWarns(
  project: BudgetForecastFields,
  now = new Date(),
): boolean {
  if (project.budget_minutes === null) return false
  if (project.budget_period === "monthly") {
    return (
      project.budget_forecast_minutes !== null &&
      project.budget_forecast_minutes > project.budget_minutes
    )
  }
  return (
    project.budget_runs_out_on !== null &&
    differenceInCalendarDays(parseIsoDate(project.budget_runs_out_on), now) <=
      RUNS_OUT_SOON_DAYS
  )
}
