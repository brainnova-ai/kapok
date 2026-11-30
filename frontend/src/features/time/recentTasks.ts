import { compareText } from "@/lib/sorting"

/** The tasks with time entries first, the latest work day first; the rest after them in
 *  their own order. */
export function recentFirst<T extends { id: string }>(
  tasks: T[],
  entries: { task: { id: string }; work_date: string }[],
): T[] {
  const lastDay = new Map<string, string>()
  for (const entry of entries) {
    const day = lastDay.get(entry.task.id)
    if (day === undefined || entry.work_date > day)
      lastDay.set(entry.task.id, entry.work_date)
  }
  const rank = (task: T) => lastDay.get(task.id) ?? ""
  // Array.sort is stable: tasks without entries keep their order.
  return [...tasks].sort((a, b) =>
    rank(b) > rank(a) ? 1 : rank(b) < rank(a) ? -1 : 0,
  )
}

/** At most this many tasks in "recently booked". */
export const RECENT_MAX = 8

export interface TaskGroup<T> {
  /** The heading: "Zuletzt gebucht", or customer and project. */
  value: string
  items: T[]
}

/** The tasks to log time on, in groups: the ones you booked lately first (latest first),
 *  then one group per project, by customer and project name ("ACME · Website"). Each
 *  task is in one group only. */
export function bookingGroups<
  T extends { id: string; project: { id: string; name: string } },
>(
  tasks: T[],
  entries: { task: { id: string }; work_date: string }[],
  {
    recentLabel,
    customerOf,
  }: {
    recentLabel: string
    /** The project's customer, if it has one. */
    customerOf: (projectId: string) => string | null
  },
): TaskGroup<T>[] {
  const booked = new Set(entries.map((entry) => entry.task.id))
  const recent = recentFirst(tasks, entries)
    .filter((task) => booked.has(task.id))
    .slice(0, RECENT_MAX)
  const inRecent = new Set(recent.map((task) => task.id))

  const byProject = new Map<string, TaskGroup<T>>()
  for (const task of tasks) {
    if (inRecent.has(task.id)) continue
    const customer = customerOf(task.project.id)
    // "Globex · Globex" would say the same twice.
    const value =
      customer && customer !== task.project.name
        ? `${customer} · ${task.project.name}`
        : task.project.name
    const group = byProject.get(task.project.id) ?? { value, items: [] }
    group.items.push(task)
    byProject.set(task.project.id, group)
  }
  const projects = [...byProject.values()].sort((a, b) =>
    compareText(a.value, b.value),
  )
  return recent.length
    ? [{ value: recentLabel, items: recent }, ...projects]
    : projects
}
