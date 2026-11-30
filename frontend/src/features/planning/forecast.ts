import type { TFunction } from "i18next"

import type { ForecastTask, WorkloadForecast } from "@/api/generated/model"
import { useGetWorkloadForecast } from "@/api/generated/workload/workload"
import { formatDate, formatDayMonth, parseIsoDate } from "@/lib/format"

import { weekLabel } from "./planning"

// The live updates refresh the forecast after the changes it depends on (it's under
// `/api/workload`), at most once a minute; until then, task lists that mount reuse it
// instead of running the fill again.
const STALE_MS = 5 * 60 * 1000

/** The forecast (everyone's capacity filled in due-date order, about a year ahead): one
 *  request shared by the task lists, My Work, the project header and the planning page. */
function useForecast<T>(
  select: (forecast: WorkloadForecast) => T,
): T | undefined {
  return useGetWorkloadForecast({ query: { select, staleTime: STALE_MS } }).data
}

export interface TaskRisk extends ForecastTask {
  /** The end of the forecast: a task without `finishes_on` isn't done by then. */
  until: string
}

export interface ProjectFinish {
  /** Empty: not done by `until`. */
  finishesOn: string | null
  until: string
}

interface Lookup {
  risks: Map<string, TaskRisk>
  finishes: Map<string, ProjectFinish>
}

// Built once per forecast: every task row looks itself up on each render.
const lookups = new WeakMap<WorkloadForecast, Lookup>()

function lookup(forecast: WorkloadForecast): Lookup {
  let found = lookups.get(forecast)
  if (!found) {
    const { until } = forecast
    found = {
      risks: new Map(
        forecast.at_risk.map((risk) => [risk.task.id, { ...risk, until }]),
      ),
      finishes: new Map(
        forecast.projects.map((project) => [
          project.project_id,
          { finishesOn: project.finishes_on, until },
        ]),
      ),
    }
    lookups.set(forecast, found)
  }
  return found
}

/** The forecast of an open task that won't be done by its due date; nothing for others. */
export function useTaskRisk(taskId: string): TaskRisk | undefined {
  return useForecast((forecast) => lookup(forecast).risks.get(taskId))
}

/** All tasks at risk (by due date), and the end of the forecast. */
export function useTasksAtRisk():
  | { tasks: ForecastTask[]; until: string }
  | undefined {
  return useForecast((forecast) => ({
    tasks: forecast.at_risk,
    until: forecast.until,
  }))
}

/** When each project with open, estimated work would be done, by project id. */
export function useProjectFinishes(): Map<string, ProjectFinish> | undefined {
  return useForecast((forecast) => lookup(forecast).finishes)
}

/** "07.11.", or with the year in another year than now. */
export function shortDate(day: string, now = new Date()): string {
  return parseIsoDate(day).getFullYear() === now.getFullYear()
    ? formatDayMonth(day)
    : formatDate(day)
}

/** The planning page's column: "KW 47", or "nach KW 41/2027". */
export function finishShort(
  finish: ProjectFinish,
  t: TFunction,
  now = new Date(),
): string {
  return finish.finishesOn === null
    ? t("forecast.finishShortLater", { week: weekLabel(finish.until, t, now) })
    : weekLabel(finish.finishesOn, t, now)
}

/** "Wird voraussichtlich nicht bis zur Fälligkeit fertig (ca. 07.11.)" */
export function riskText(
  risk: Pick<TaskRisk, "finishes_on" | "until">,
  t: TFunction,
  now = new Date(),
): string {
  return risk.finishes_on === null
    ? t("forecast.atRiskLater", { date: formatDate(risk.until) })
    : t("forecast.atRisk", { date: shortDate(risk.finishes_on, now) })
}
