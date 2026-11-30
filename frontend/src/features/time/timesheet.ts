import { z } from "zod"

import type {
  DayCapacity,
  ProjectRef,
  TimeEntryRead,
} from "@/api/generated/model"
import { isWeekend } from "@/features/team/calendar"

/** Timesheet URL params: any day of the wanted week, and whose sheet (default: mine). */
export const timesheetSearch = z.object({
  week: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  user: z.string().optional().catch(undefined),
  /** Everyone's week instead of one person's. */
  view: z.literal("team").optional().catch(undefined),
})

export type TimesheetSearch = z.infer<typeof timesheetSearch>

export interface TimesheetProject {
  project: ProjectRef
  /** Minutes per day, Monday first. */
  days: number[]
  total: number
}

export interface Timesheet {
  /** Most hours first. */
  projects: TimesheetProject[]
  dayTotals: number[]
  total: number
}

/** Sums one person's stopped entries per project and day. */
export function buildTimesheet(
  entries: TimeEntryRead[],
  days: string[],
): Timesheet {
  const projects = new Map<string, TimesheetProject>()
  const dayTotals = days.map(() => 0)

  for (const entry of entries) {
    const day = days.indexOf(entry.work_date)
    if (day === -1 || entry.duration_minutes === null) continue
    let row = projects.get(entry.project.id)
    if (!row) {
      row = { project: entry.project, days: days.map(() => 0), total: 0 }
      projects.set(entry.project.id, row)
    }
    row.days[day] = (row.days[day] ?? 0) + entry.duration_minutes
    row.total += entry.duration_minutes
    dayTotals[day] = (dayTotals[day] ?? 0) + entry.duration_minutes
  }

  return {
    projects: [...projects.values()].sort(
      (a, b) =>
        b.total - a.total || a.project.name.localeCompare(b.project.name),
    ),
    dayTotals,
    total: dayTotals.reduce((sum, minutes) => sum + minutes, 0),
  }
}

export interface TimesheetSeries {
  /** `p1`… for the colored projects, `other` for the rest. */
  key: string
  /** The project, or null when several projects are folded into `other`. */
  project: ProjectRef | null
  days: number[]
  total: number
}

/**
 * The first `colors` projects as their own series, the rest folded into `other`. A
 * single leftover project keeps its name there.
 */
export function chartSeries(
  projects: TimesheetProject[],
  colors: number,
): TimesheetSeries[] {
  const series: TimesheetSeries[] = projects
    .slice(0, colors)
    .map((row, index) => ({ key: `p${index + 1}`, ...row }))
  const rest = projects.slice(colors)
  const [first] = rest
  if (first) {
    series.push({
      key: "other",
      project: rest.length === 1 ? first.project : null,
      days: first.days.map((_, day) =>
        rest.reduce((sum, row) => sum + (row.days[day] ?? 0), 0),
      ),
      total: rest.reduce((sum, row) => sum + row.total, 0),
    })
  }
  return series
}

/** A day off entirely (a holiday or a whole-day absence), or for some minutes (partial
 *  absences only); `null` on a normal day. */
export type DayOff = { whole: true } | { whole: false; minutes: number } | null

export function dayOff(day: DayCapacity | undefined): DayOff {
  if (!day) return null
  if (day.holiday !== null) return { whole: true }
  if (day.absences.length === 0) return null
  if (day.absences.some((absence) => absence.minutes === null))
    return { whole: true }
  // What the absences take from the target (overlaps counted once); without weekly
  // hours there is no target, so their own minutes.
  const minutes =
    day.scheduled_minutes > 0
      ? day.scheduled_minutes - day.capacity_minutes
      : day.absences.reduce((sum, absence) => sum + (absence.minutes ?? 0), 0)
  return { whole: false, minutes }
}

/** A day without a target, greyed out: a holiday or whole day off, or a day the weekly
 *  hours leave free (`hasSchedule`; without weekly hours, Saturday and Sunday). */
export function isFreeDay(
  date: string,
  day: DayCapacity | undefined,
  hasSchedule: boolean,
): boolean {
  if (dayOff(day)?.whole) return true
  return hasSchedule && day ? day.scheduled_minutes === 0 : isWeekend(date)
}

/** The capacity days by date: a week still on screen while the next loads matches none. */
export function capacityByDate(
  days: DayCapacity[] | undefined,
): Map<string, DayCapacity> {
  return new Map((days ?? []).map((day) => [day.date, day]))
}
