import type { TaskRead, TimeEntryRead } from "@/api/generated/model"

import { myWorkGroup } from "./grouping"
import { isOpen } from "./status"

export interface DueSummary {
  /** Open tasks in My work's overdue group (not the paused ones). */
  overdue: number
  /** The earliest due date among them. */
  oldestOverdue: string | null
  /** The open task due next, from today on. */
  next: TaskRead | null
}

/** Overdue and next due, counted the way My work groups the tasks. */
export function dueSummary(tasks: TaskRead[], now = new Date()): DueSummary {
  let overdue = 0
  let oldestOverdue: string | null = null
  let next: TaskRead | null = null

  for (const task of tasks) {
    if (task.due_date === null || !isOpen(task.status)) continue
    const group = myWorkGroup(task, now)
    if (group === "overdue") {
      overdue += 1
      if (oldestOverdue === null || task.due_date < oldestOverdue)
        oldestOverdue = task.due_date
    } else if (
      group !== "paused" &&
      (next?.due_date == null ||
        task.due_date < next.due_date ||
        (task.due_date === next.due_date && task.position < next.position))
    ) {
      next = task
    }
  }
  return { overdue, oldestOverdue, next }
}

/** Stopped entries' minutes in total and billable. */
export function loggedMinutes(entries: TimeEntryRead[]): {
  total: number
  billable: number
} {
  let total = 0
  let billable = 0
  for (const entry of entries) {
    if (entry.duration_minutes === null) continue
    total += entry.duration_minutes
    if (entry.billable) billable += entry.duration_minutes
  }
  return { total, billable }
}
