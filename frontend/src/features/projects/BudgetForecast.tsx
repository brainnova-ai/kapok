import type { TFunction } from "i18next"
import { HourglassIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  formatDate,
  formatDayMonth,
  formatDuration,
  formatMonth,
} from "@/lib/format"
import { cn } from "@/lib/utils"

import { type BudgetForecastFields, forecastWarns } from "./forecast"

/**
 * Where the current pace takes the budget, as a note below its numbers: "Reicht bei
 * aktuellem Tempo bis ca. 12.11.2026", or for a monthly budget "Voraussichtlich 52:00 h
 * von 40:00 h im Oktober" (plus the day it's used up if that goes over). Muted; with an
 * orange icon and full-strength text when it needs attention (see forecastWarns).
 * `compact` (table cells) shows a short form with the full sentence in a tooltip.
 * Nothing while the backend has no forecast.
 */
export function BudgetForecast({
  project,
  compact = false,
}: {
  project: BudgetForecastFields
  compact?: boolean
}) {
  const { t } = useTranslation()
  const texts = forecastTexts(project, t)
  if (texts === null) return null
  const warns = forecastWarns(project)

  const content = (
    <>
      {warns && (
        <HourglassIcon
          className="text-cta-hover mt-px size-3.5 shrink-0"
          aria-label={t("projects.forecast.warning")}
        />
      )}
      {compact ? (
        <>
          <span aria-hidden>{texts.short}</span>
          <span className="sr-only">{texts.full}</span>
        </>
      ) : (
        texts.full
      )}
    </>
  )
  const classes = cn(
    "flex items-start gap-1 font-mono text-xs",
    warns ? "text-foreground" : "text-muted-foreground",
  )
  if (!compact) return <p className={classes}>{content}</p>
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={classes} />}>
        {content}
      </TooltipTrigger>
      <TooltipContent>{texts.full}</TooltipContent>
    </Tooltip>
  )
}

export function forecastTexts(
  project: BudgetForecastFields,
  t: TFunction,
): { full: string; short: string } | null {
  const budget = project.budget_minutes
  if (budget === null) return null
  if (project.budget_period === "monthly") {
    const forecast = project.budget_forecast_minutes
    if (forecast === null || project.budget_month === null) return null
    const values = {
      forecast: formatDuration(forecast),
      budget: formatDuration(budget),
      month: formatMonth(project.budget_month),
    }
    return {
      full:
        project.budget_runs_out_on === null
          ? t("projects.forecast.month", values)
          : t("projects.forecast.monthRunsOut", {
              ...values,
              date: formatDayMonth(project.budget_runs_out_on),
            }),
      short: t("projects.forecast.monthShort", values),
    }
  }
  if (project.budget_runs_out_on === null) return null
  const date = formatDate(project.budget_runs_out_on)
  return {
    full: t("projects.forecast.total", { date }),
    short: t("projects.forecast.totalShort", { date }),
  }
}
