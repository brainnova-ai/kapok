import type { TaskRead } from "@/api/generated/model"
import { endOfWeek, today } from "@/lib/dates"
import { compareText } from "@/lib/sorting"

export type DueGroup = "overdue" | "today" | "week" | "later" | "none"
export type MyWorkGroup = DueGroup | "paused"

/** Which heading a task goes under on My work, by its due date. */
export function dueGroup(task: TaskRead, now = new Date()): DueGroup {
  if (task.due_date === null) return "none"
  if (task.due_date < today(now)) return "overdue"
  if (task.due_date === today(now)) return "today"
  if (task.due_date <= endOfWeek(now)) return "week"
  return "later"
}

/** Like `dueGroup`, but paused tasks get their own group at the end, so they don't look
 *  forgotten (or overdue). */
export function myWorkGroup(task: TaskRead, now = new Date()): MyWorkGroup {
  if (task.status === "paused") return "paused"
  return dueGroup(task, now)
}

/** My work's groups, top to bottom. */
export const myWorkGroups: MyWorkGroup[] = [
  "overdue",
  "today",
  "week",
  "later",
  "none",
  "paused",
]

/** My work's sections, top to bottom: what's due this week (overdue included), what
 *  you got lately, what you're working on, what hasn't started; finished ones (when the
 *  filter shows them) and paused ones at the end. */
export type UrgencyGroup =
  | "soon"
  | "new"
  | "inProgress"
  | "notStarted"
  | "finished"
  | "paused"

export const urgencyGroups: UrgencyGroup[] = [
  "soon",
  "new",
  "inProgress",
  "notStarted",
  "finished",
  "paused",
]

/** The first of My work's sections a task fits; `isNew`: assigned to you in the last
 *  days. */
export function urgencyGroup(
  task: TaskRead,
  isNew: boolean,
  now = new Date(),
): UrgencyGroup {
  if (task.status === "done" || task.status === "closed") return "finished"
  if (task.status === "paused") return "paused"
  if (task.due_date !== null && task.due_date <= endOfWeek(now)) return "soon"
  if (isNew) return "new"
  return task.status === "in_progress" ? "inProgress" : "notStarted"
}

/** Tasks by project, named "Customer › Project" (just the project where the customer
 *  is called the same), in that alphabetical order. */
export function projectGroups(
  tasks: readonly TaskRead[],
  customerOf: (projectId: string) => string | null,
): { key: string; label: string; tasks: TaskRead[] }[] {
  const groups = new Map<
    string,
    { key: string; label: string; tasks: TaskRead[] }
  >()
  for (const task of tasks) {
    let group = groups.get(task.project.id)
    if (!group) {
      const customer = customerOf(task.project.id)
      group = {
        key: task.project.id,
        label:
          customer && customer !== task.project.name
            ? `${customer} › ${task.project.name}`
            : task.project.name,
        tasks: [],
      }
      groups.set(task.project.id, group)
    }
    group.tasks.push(task)
  }
  return [...groups.values()].sort((a, b) => compareText(a.label, b.label))
}

/** The order within a group: by due date, then as in the project. */
export function byDueDate(a: TaskRead, b: TaskRead): number {
  return (
    (a.due_date ?? "").localeCompare(b.due_date ?? "") ||
    a.position - b.position
  )
}

/** Tasks in My work's order: by group, then by due date (e.g. for the palette's
 *  suggestions, so they read like the page). */
export function inMyWorkOrder(
  tasks: readonly TaskRead[],
  now = new Date(),
): TaskRead[] {
  const rank = (task: TaskRead) => myWorkGroups.indexOf(myWorkGroup(task, now))
  return tasks.toSorted((a, b) => rank(a) - rank(b) || byDueDate(a, b))
}
