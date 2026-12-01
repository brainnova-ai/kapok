import type {
  ProjectRef,
  TimeEntryRead,
  TimeEntryTaskRef,
} from "@/api/generated/model"

import { billedHundredths, entryAmountCents } from "./csv"

/** Which time the customer report includes. */
export const BILLABLE_FILTERS = ["all", "billable", "non_billable"] as const
export type BillableFilter = (typeof BILLABLE_FILTERS)[number]

/** Hours in hundredths, each entry rounded on its own (billedHundredths), so every
 *  total is the sum of the lines above it. */
export interface Totals {
  hundredths: number
  billableHundredths: number
  /** Billed hours times each entry's saved rate, rounded per entry (like the CSV). */
  amountCents: number
  /** Billable hours without a saved rate: missing from the amount. */
  unratedHundredths: number
}

export interface ReportTask extends Totals {
  task: TimeEntryTaskRef
  /** Oldest first, then by person. */
  entries: TimeEntryRead[]
}

export interface ReportProject extends Totals {
  project: ProjectRef
  tasks: ReportTask[]
}

export interface CustomerReport extends Totals {
  projects: ReportProject[]
}

const empty = (): Totals => ({
  hundredths: 0,
  billableHundredths: 0,
  amountCents: 0,
  unratedHundredths: 0,
})

function add(totals: Totals, entry: TimeEntryRead): void {
  const hundredths = billedHundredths(entry.duration_minutes ?? 0)
  totals.hundredths += hundredths
  if (!entry.billable) return
  totals.billableHundredths += hundredths
  totals.amountCents += entryAmountCents(entry)
  if (entry.hourly_rate_cents === null) totals.unratedHundredths += hundredths
}

/** Whether a finished entry belongs in an export with this filter (running timers never). */
export function included(
  entry: TimeEntryRead,
  filter: BillableFilter,
): boolean {
  if (entry.duration_minutes === null) return false // a running timer
  if (filter === "billable") return entry.billable
  if (filter === "non_billable") return !entry.billable
  return true
}

const byName = (a: string, b: string) =>
  a.localeCompare(b, "de", { sensitivity: "base" })

const byKey = (a: string, b: string) =>
  a.localeCompare(b, "de", { numeric: true })

/** By key, with subtasks right after their parent (even when the parent has no time). */
function byTask(a: TimeEntryTaskRef, b: TimeEntryTaskRef): number {
  return (
    byKey(a.parent?.key ?? a.key, b.parent?.key ?? b.key) ||
    Number(a.parent !== null) - Number(b.parent !== null) ||
    byKey(a.key, b.key)
  )
}

/** One customer's entries grouped into projects (by name) and tasks (by key, subtasks
 *  after their parent), with totals at every level. Running timers are left out. */
export function buildCustomerReport(
  entries: TimeEntryRead[],
  filter: BillableFilter,
): CustomerReport {
  const report: CustomerReport = { ...empty(), projects: [] }
  const projects = new Map<string, ReportProject>()
  const tasks = new Map<string, ReportTask>()

  for (const entry of entries) {
    if (!included(entry, filter)) continue
    let project = projects.get(entry.project.id)
    if (!project) {
      project = { ...empty(), project: entry.project, tasks: [] }
      projects.set(entry.project.id, project)
      report.projects.push(project)
    }
    let task = tasks.get(entry.task.id)
    if (!task) {
      task = { ...empty(), task: entry.task, entries: [] }
      tasks.set(entry.task.id, task)
      project.tasks.push(task)
    }
    task.entries.push(entry)
    add(task, entry)
    add(project, entry)
    add(report, entry)
  }

  report.projects.sort((a, b) => byName(a.project.name, b.project.name))
  for (const project of report.projects) {
    project.tasks.sort((a, b) => byTask(a.task, b.task))
    for (const task of project.tasks) {
      task.entries.sort(
        (a, b) =>
          a.work_date.localeCompare(b.work_date) ||
          byName(a.user.name, b.user.name),
      )
    }
  }
  return report
}
