import { z } from "zod"

import type { GetTimeReportParams } from "@/api/generated/model"
import { addDays, isMonthOver, startOfWeek } from "@/lib/dates"
import { parseIsoDate, toIsoDate } from "@/lib/format"

export const RANGE_PRESETS = [
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "this_year",
  "custom",
] as const

export type RangePreset = (typeof RANGE_PRESETS)[number]

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined)

/** Report filters as URL search params. Invalid values in a pasted URL are dropped. */
export const reportSearch = z.object({
  range: z.enum(RANGE_PRESETS).optional().catch(undefined),
  /** Only used with range=custom. */
  from: isoDay,
  to: isoDay,
  customer: z.string().optional().catch(undefined),
  project: z.string().optional().catch(undefined),
  user: z.string().optional().catch(undefined),
  /** A task category: the team's own filter, not for customers. */
  category: z.string().optional().catch(undefined),
})

export type ReportSearch = z.infer<typeof reportSearch>

export const DEFAULT_RANGE = "this_month" satisfies RangePreset

/** First and last day (both included) of a preset, relative to `now`. */
export function presetRange(
  preset: Exclude<RangePreset, "custom">,
  now = new Date(),
): { from: string; to: string } {
  const year = now.getFullYear()
  const month = now.getMonth()
  switch (preset) {
    case "this_week": {
      const monday = parseIsoDate(startOfWeek(now))
      return { from: toIsoDate(monday), to: toIsoDate(addDays(monday, 6)) }
    }
    case "last_week": {
      const monday = addDays(parseIsoDate(startOfWeek(now)), -7)
      return { from: toIsoDate(monday), to: toIsoDate(addDays(monday, 6)) }
    }
    case "this_month":
      return {
        from: toIsoDate(new Date(year, month, 1)),
        to: toIsoDate(new Date(year, month + 1, 0)),
      }
    case "last_month":
      return {
        from: toIsoDate(new Date(year, month - 1, 1)),
        to: toIsoDate(new Date(year, month, 0)),
      }
    case "this_year":
      return {
        from: toIsoDate(new Date(year, 0, 1)),
        to: toIsoDate(new Date(year, 11, 31)),
      }
  }
}

/** The date range the filters describe. A custom range falls back to this month for
 *  any missing end, and swaps ends given in the wrong order. */
export function reportRange(
  search: ReportSearch,
  now = new Date(),
): { from: string; to: string } {
  const preset = search.range ?? DEFAULT_RANGE
  if (preset !== "custom") return presetRange(preset, now)
  const fallback = presetRange(DEFAULT_RANGE, now)
  const from = search.from ?? fallback.from
  const to = search.to ?? fallback.to
  return from <= to ? { from, to } : { from: to, to: from }
}

/** Parameters for the report and the CSV export. */
export function toReportParams(
  search: ReportSearch,
  now = new Date(),
): GetTimeReportParams {
  const { from, to } = reportRange(search, now)
  return {
    date_from: from,
    date_to: to,
    ...(search.customer && { customer_id: [search.customer] }),
    ...(search.project && { project_id: [search.project] }),
    ...(search.user && { user_id: [search.user] }),
    ...(search.category && { category_id: [search.category] }),
  }
}

/** The range's month (its first day) when it covers exactly one calendar month, else null:
 *  only then can a month be marked as invoiced. */
export function singleMonth(range: {
  from: string
  to: string
}): string | null {
  const from = parseIsoDate(range.from)
  const last = new Date(from.getFullYear(), from.getMonth() + 1, 0)
  return from.getDate() === 1 && range.to === toIsoDate(last)
    ? range.from
    : null
}

/** Why the report can't mark its month as invoiced or unlock it: the month isn't over yet
 *  (locking only), or a project, person or category filter hides part of the customer's
 *  time, while
 *  a lock always covers all of it. */
export type BillingBlocker = "month_not_over" | "filtered"

export interface BillingMonth {
  /** The month's first day (an API day). */
  month: string
  /** Why the month can't be marked as invoiced here, or null when it can. */
  lockBlocker: BillingBlocker | null
  /** Why an invoiced month can't be unlocked here, or null when it can. */
  unlockBlocker: BillingBlocker | null
}

/** The month the report can mark as invoiced (and unlock), or null when the range isn't
 *  exactly one month. Locking and unlocking are only offered while the report shows the
 *  customer's whole month, and locking only once that month is over. */
export function billingMonth(
  search: ReportSearch,
  now = new Date(),
): BillingMonth | null {
  const month = singleMonth(reportRange(search, now))
  if (month === null) return null
  const filtered: BillingBlocker | null =
    search.project || search.user || search.category ? "filtered" : null
  return {
    month,
    lockBlocker: isMonthOver(month, now) ? filtered : "month_not_over",
    unlockBlocker: filtered,
  }
}
