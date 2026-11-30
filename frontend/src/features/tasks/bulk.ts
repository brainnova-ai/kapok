import type { TaskBulkUpdate, TaskRead } from "@/api/generated/model"

/** One change for all selected tasks (bulk edit): one field at a time. */
export type BulkChange = Omit<TaskBulkUpdate, "task_ids">

/** The bulk requests that put the tasks back the way they were before `change` (tasks
 *  with the same old value share one). */
export function undoRequests(
  tasks: TaskRead[],
  change: BulkChange,
): TaskBulkUpdate[] {
  const requests: TaskBulkUpdate[] = []
  if (change.status != null) {
    for (const [status, ids] of groupBy(tasks, (task) => task.status)) {
      requests.push({ task_ids: ids, status })
    }
  }
  if (change.due_date !== undefined) {
    for (const [due_date, ids] of groupBy(tasks, (task) => task.due_date)) {
      requests.push({ task_ids: ids, due_date })
    }
  }
  if (change.billable !== undefined) {
    for (const [billable, ids] of groupBy(tasks, (task) => task.billable)) {
      requests.push({ task_ids: ids, billable })
    }
  }
  if (change.category_id !== undefined) {
    for (const [category_id, ids] of groupBy(
      tasks,
      (task) => task.category_id,
    )) {
      requests.push({ task_ids: ids, category_id })
    }
  }
  for (const userId of change.add_assignee_ids ?? []) {
    // Only where the person wasn't assigned already.
    const ids = tasks.filter((task) => !assigned(task, userId)).map(idOf)
    if (ids.length > 0)
      requests.push({ task_ids: ids, remove_assignee_ids: [userId] })
  }
  for (const userId of change.remove_assignee_ids ?? []) {
    // Only where the person was assigned.
    const ids = tasks.filter((task) => assigned(task, userId)).map(idOf)
    if (ids.length > 0)
      requests.push({ task_ids: ids, add_assignee_ids: [userId] })
  }
  return requests
}

/** Whether `change` can be undone: removing someone who isn't an active teammate (anymore)
 *  can't, because only active teammates can be assigned. */
export function canUndo(
  change: BulkChange,
  activeUserIds: ReadonlySet<string>,
): boolean {
  return (change.remove_assignee_ids ?? []).every((id) => activeUserIds.has(id))
}

function assigned(task: TaskRead, userId: string): boolean {
  return task.assignees.some((user) => user.id === userId)
}

function idOf(task: TaskRead): string {
  return task.id
}

function groupBy<T>(
  tasks: TaskRead[],
  value: (task: TaskRead) => T,
): Map<T, string[]> {
  const groups = new Map<T, string[]>()
  for (const task of tasks) {
    const key = value(task)
    const ids = groups.get(key)
    if (ids) ids.push(task.id)
    else groups.set(key, [task.id])
  }
  return groups
}
