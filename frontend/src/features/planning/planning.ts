import { differenceInCalendarDays, getISOWeekYear } from "date-fns"
import type { TFunction } from "i18next"
import { z } from "zod"

import type {
  GetWorkloadParams,
  ProjectColor,
  Workload,
  WorkloadFlag,
  WorkloadUnit,
} from "@/api/generated/model"
import { shiftMonth, shiftWeek } from "@/features/team/calendar"
import { type UsageLevel, usageLevel } from "@/features/time/usage"
import { isoWeek, startOfWeek } from "@/lib/dates"
import { formatDuration, formatDurationInput, parseIsoDate } from "@/lib/format"

export type Axis = "people" | "projects"
export type Zoom = "weeks" | "months"

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined)

/** The planning page's state in the URL. Invalid values in a pasted URL are dropped. */
export const planningSearch = z.object({
  /** Rows per person (default) or per project; or the conflicts (and suggestions). */
  axis: z.enum(["people", "projects", "conflicts"]).optional().catch(undefined),
  /** Columns per week (default) or per month; or "days", the day plan's week. */
  zoom: z.enum(["days", "weeks", "months"]).optional().catch(undefined),
  /** Any day of the first week or month shown; empty means today. */
  from: isoDay,
  /** Only these projects' rows: their keys, comma-separated. */
  project: z
    .string()
    .regex(/^[A-Z][A-Z0-9]{1,9}(,[A-Z][A-Z0-9]{1,9})*$/)
    .optional()
    .catch(undefined),
  /** Only this person's rows (a user id). */
  person: z.string().optional().catch(undefined),
  /** Opens the conflicts tab (for links, e.g. the plan's notification); the page
   *  takes it out of the URL again. */
  conflicts: z.boolean().optional().catch(undefined),
})

export type PlanningSearch = z.infer<typeof planningSearch>

/** Columns at full width; a narrow table shows fewer (see PlanTable). */
export const WEEKS = 8
export const MONTHS = 5

/** The column for work without a due date. */
export const UNDATED = "undated"
/** The row for work nobody has yet ("Nicht zugewiesen"). */
export const NOBODY = "nobody"
/** The bar's grey part for the projects beyond the first BAR_PROJECTS ("Weitere"). */
export const OTHERS = "others"
export const BAR_PROJECTS = 6

/** The first column's day: the Monday of `from`'s week, or the 1st of its month. */
export function firstColumn(zoom: Zoom, from: string): string {
  return zoom === "weeks"
    ? startOfWeek(parseIsoDate(from))
    : shiftMonth(from, 0)
}

/** The columns' days (Mondays, or the 1st of each month), without the undated one. */
export function planColumns(zoom: Zoom, from: string): string[] {
  const first = firstColumn(zoom, from)
  return zoom === "weeks"
    ? Array.from({ length: WEEKS }, (_, index) => shiftWeek(first, index))
    : Array.from({ length: MONTHS }, (_, index) => shiftMonth(first, index))
}

/** The weeks to ask for: the columns' weeks, or for months every week that touches
 *  them (from the Monday before the first month's 1st). */
export function workloadParams(zoom: Zoom, from: string): GetWorkloadParams {
  const first = firstColumn(zoom, from)
  if (zoom === "weeks") return { date_from: first, weeks: WEEKS }
  const monday = startOfWeek(parseIsoDate(first))
  const end = shiftMonth(first, MONTHS) // the 1st after the last month
  const days = differenceInCalendarDays(parseIsoDate(end), parseIsoDate(monday))
  return { date_from: monday, weeks: Math.ceil(days / 7) }
}

/** The zoom a plan (or its conflicts) was loaded for: the weeks zoom asks for WEEKS
 *  weeks, the months zoom for more (every week touching MONTHS months). */
export function zoomOf(plan: { date_from: string; date_to: string }): Zoom {
  const days =
    differenceInCalendarDays(
      parseIsoDate(plan.date_to),
      parseIsoDate(plan.date_from),
    ) + 1
  return days === 7 * WEEKS ? "weeks" : "months"
}

/** "KW 47"; with `now`, also the year of a week in another (ISO) year than now's:
 *  "KW 3/2027". */
export function weekLabel(day: string, t: TFunction, now?: Date): string {
  const number = isoWeek(day)
  const year = getISOWeekYear(parseIsoDate(day))
  return now === undefined || year === getISOWeekYear(now)
    ? t("timesheet.week", { number })
    : t("forecast.weekOfYear", { number, year })
}

/** Keeps the plan on screen while other weeks or months load, instead of a skeleton; not
 *  across a zoom change, where the old weeks would be summed into months (or the other
 *  way round) until the new ones arrive. */
export function keepSameZoom(zoom: Zoom) {
  return <T extends { date_from: string; date_to: string }>(
    previous: T | undefined,
  ): T | undefined =>
    previous !== undefined && zoomOf(previous) === zoom ? previous : undefined
}

/** The column a unit or a capacity counts in: its week, its month, or UNDATED. */
export function columnOf(
  part: { week: string | null; month: string | null },
  zoom: Zoom,
): string {
  return (zoom === "weeks" ? part.week : part.month) ?? UNDATED
}

const key = (...parts: string[]) => parts.join("|")

/** Minutes summed per row and column, from one response. */
export interface PlanTotals {
  /** A person's (or NOBODY's) planned minutes, all projects. */
  person(personId: string, column: string): number
  personProject(personId: string, projectId: string, column: string): number
  project(projectId: string, column: string): number
  /** Everything planned: tasks, reservations, nobody's work. */
  demand(column: string): number
  capacity(personId: string, column: string): number
  teamCapacity(column: string): number
}

export function planTotals(workload: Workload, zoom: Zoom): PlanTotals {
  const sums = new Map<string, number>()
  const add = (at: string, minutes: number) =>
    sums.set(at, (sums.get(at) ?? 0) + minutes)
  for (const unit of workload.units) {
    const column = columnOf(unit, zoom)
    const person = unit.person_id ?? NOBODY
    add(key("person", person, column), unit.minutes)
    add(key("personProject", person, unit.project_id, column), unit.minutes)
    add(key("project", unit.project_id, column), unit.minutes)
    add(key("demand", column), unit.minutes)
  }
  for (const part of workload.capacity) {
    const column = columnOf(part, zoom)
    add(key("capacity", part.person_id, column), part.minutes)
    add(key("team", column), part.minutes)
  }
  const get = (...parts: string[]) => sums.get(key(...parts)) ?? 0
  return {
    person: (personId, column) => get("person", personId, column),
    personProject: (personId, projectId, column) =>
      get("personProject", personId, projectId, column),
    project: (projectId, column) => get("project", projectId, column),
    demand: (column) => get("demand", column),
    capacity: (personId, column) => get("capacity", personId, column),
    teamCapacity: (column) => get("team", column),
  }
}

/** The units shown: in one of the columns, or undated. A months request also covers the
 *  edges of the neighbouring months, which aren't shown. */
export function shownUnits(
  workload: Workload,
  zoom: Zoom,
  columns: string[],
): WorkloadUnit[] {
  const shown = new Set([...columns, UNDATED])
  return workload.units.filter((unit) => shown.has(columnOf(unit, zoom)))
}

/** Keys (a person's or a project's id) by their minutes, most first; ties by `order`. */
function byMinutes(
  units: WorkloadUnit[],
  keyOf: (unit: WorkloadUnit) => string,
  order: string[],
): string[] {
  const minutes = new Map<string, number>()
  for (const unit of units) {
    const at = keyOf(unit)
    minutes.set(at, (minutes.get(at) ?? 0) + unit.minutes)
  }
  const rank = (at: string) => {
    const index = order.indexOf(at)
    return index === -1 ? order.length : index
  }
  return [...minutes.keys()].sort(
    (a, b) =>
      (minutes.get(b) ?? 0) - (minutes.get(a) ?? 0) || rank(a) - rank(b),
  )
}

/** The projects a person (or NOBODY) has work in, most minutes first; `projectIds` gives
 *  the order on ties (customer and name, as the response lists them). */
export function projectsOf(
  units: WorkloadUnit[],
  personId: string,
  projectIds: string[],
): string[] {
  return byMinutes(
    units.filter((unit) => (unit.person_id ?? NOBODY) === personId),
    (unit) => unit.project_id,
    projectIds,
  )
}

/** The people (and NOBODY) working on a project, most minutes first. */
export function peopleOf(
  units: WorkloadUnit[],
  projectId: string,
  personIds: string[],
): string[] {
  return byMinutes(
    units.filter((unit) => unit.project_id === projectId),
    (unit) => unit.person_id ?? NOBODY,
    [...personIds, NOBODY],
  )
}

/** A person's load against their capacity: orange from 80 %, red above 100 %. Nothing
 *  planned is fine, also without capacity. */
export function loadLevel(load: number, capacity: number): UsageLevel {
  return load === 0 ? "ok" : usageLevel(load, capacity)
}

/** "32:00 / 40:00 h" */
export function loadLabel(load: number, capacity: number): string {
  return `${formatDurationInput(load)} / ${formatDuration(capacity)}`
}

export interface BarPart {
  /** A project's id, or OTHERS. */
  key: string
  /** Empty for OTHERS (grey). */
  color: ProjectColor | null
  minutes: number
  /** Reserved time no task covers yet (hatched). */
  reserved: boolean
}

/** A cell's stacked bar: its minutes per project, in the row's order (`order`, most
 *  minutes first), each project's tasks and then its uncovered reservation. Projects
 *  beyond the first BAR_PROJECTS of the row share one grey part. */
export function barParts(
  units: WorkloadUnit[],
  order: string[],
  colors: Map<string, ProjectColor>,
): BarPart[] {
  const shown = order.slice(0, BAR_PROJECTS)
  const minutes = new Map<string, number>()
  for (const unit of units) {
    const project = shown.includes(unit.project_id) ? unit.project_id : OTHERS
    const at = key(project, unit.source)
    minutes.set(at, (minutes.get(at) ?? 0) + unit.minutes)
  }
  const parts: BarPart[] = []
  for (const project of [...shown, OTHERS]) {
    for (const source of ["task", "reservation"] as const) {
      const value = minutes.get(key(project, source)) ?? 0
      if (value > 0) {
        parts.push({
          key: key(project, source),
          color: project === OTHERS ? null : (colors.get(project) ?? null),
          minutes: value,
          reserved: source === "reservation",
        })
      }
    }
  }
  return parts
}

/** A person whose load in a column exceeds their capacity, and the other projects they
 *  have work in there. */
export interface Collision {
  personId: string
  load: number
  capacity: number
  otherProjectIds: string[]
}

/** Where a project's cell collides: the people with hours of it in the column whose
 *  load there is above their capacity. Nobody's work has no capacity, so it never does. */
export function collisions(
  units: WorkloadUnit[],
  totals: PlanTotals,
  zoom: Zoom,
  projectId: string,
  column: string,
): Collision[] {
  if (column === UNDATED) return []
  const inColumn = units.filter((unit) => columnOf(unit, zoom) === column)
  const people = new Set(
    inColumn
      .filter((unit) => unit.project_id === projectId && unit.minutes > 0)
      .map((unit) => unit.person_id)
      .filter((personId) => personId !== null),
  )
  return [...people].flatMap((personId) => {
    const load = totals.person(personId, column)
    const capacity = totals.capacity(personId, column)
    if (loadLevel(load, capacity) !== "over") return []
    const others = new Set(
      inColumn
        .filter(
          (unit) =>
            unit.person_id === personId &&
            unit.project_id !== projectId &&
            unit.minutes > 0,
        )
        .map((unit) => unit.project_id),
    )
    return [{ personId, load, capacity, otherProjectIds: [...others] }]
  })
}

export interface TaskLine {
  kind: "task"
  taskId: string
  projectId: string
  personId: string | null
  minutes: number
  flags: WorkloadFlag[]
}

export interface ReservationLine {
  kind: "reservation"
  projectId: string
  personId: string | null
  reserved: number
  /** The part of it the tasks fill. */
  covered: number
}

export type CellLine = TaskLine | ReservationLine

/** What's behind a cell's number: one line per task and person (a repeating task's
 *  projected one apart from its current one), most minutes first, then the
 *  reservations with how much of them the tasks fill. */
export function cellLines(units: WorkloadUnit[]): CellLine[] {
  const tasks = new Map<string, TaskLine>()
  const reservations = new Map<string, ReservationLine>()
  for (const unit of units) {
    if (unit.source === "reservation" || unit.task_id === null) {
      const at = key(unit.project_id, unit.person_id ?? NOBODY)
      const line = reservations.get(at) ?? {
        kind: "reservation",
        projectId: unit.project_id,
        personId: unit.person_id,
        reserved: 0,
        covered: 0,
      }
      const reserved = unit.reserved_minutes ?? unit.minutes
      line.reserved += reserved
      line.covered += reserved - unit.minutes
      reservations.set(at, line)
      continue
    }
    const projected = unit.flags.includes("projected_repeat")
    const at = key(unit.task_id, unit.person_id ?? NOBODY, String(projected))
    const line = tasks.get(at) ?? {
      kind: "task",
      taskId: unit.task_id,
      projectId: unit.project_id,
      personId: unit.person_id,
      minutes: 0,
      flags: [],
    }
    line.minutes += unit.minutes
    line.flags = [...new Set([...line.flags, ...unit.flags])]
    tasks.set(at, line)
  }
  return [
    ...[...tasks.values()].sort((a, b) => b.minutes - a.minutes),
    ...reservations.values(),
  ]
}

/** The open tasks with work left but no due date (their units have no week), with their
 *  remaining minutes, most first. */
export function undatedTasks(
  workload: Workload,
): { taskId: string; minutes: number }[] {
  const minutes = new Map<string, number>()
  for (const unit of workload.units) {
    if (unit.week === null && unit.source === "task" && unit.task_id !== null)
      minutes.set(unit.task_id, (minutes.get(unit.task_id) ?? 0) + unit.minutes)
  }
  return [...minutes]
    .map(([taskId, total]) => ({ taskId, minutes: total }))
    .sort((a, b) => b.minutes - a.minutes)
}

/** The ids of the projects whose keys the URL names; null means all. Keys of projects
 *  that aren't in the plan (no open work any more, a pasted link) are left out; with
 *  none left, it's all of them. */
export function projectFilter(
  workload: Pick<Workload, "projects"> | undefined,
  keys: string | undefined,
): Set<string> | null {
  if (!keys || workload === undefined) return null
  const wanted = new Set(keys.split(","))
  const ids = workload.projects
    .filter((project) => wanted.has(project.key))
    .map((project) => project.id)
  return ids.length === 0 ? null : new Set(ids)
}

/** The person the URL names, if they're in the plan (active); undefined means all. */
export function personFilter(
  workload: { people: { user: { id: string } }[] } | undefined,
  personId: string | undefined,
): string | undefined {
  return workload?.people.some(({ user }) => user.id === personId)
    ? personId
    : undefined
}
