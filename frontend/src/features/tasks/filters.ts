import { z } from "zod"

import { type ListTasksParams, TaskStatus } from "@/api/generated/model"
import { addDays, endOfWeek, startOfWeek, today } from "@/lib/dates"
import { toIsoDate } from "@/lib/format"
import { openStatuses } from "./status"

const OPEN: TaskStatus[] = openStatuses

/** Task filters as URL search params, shared by the list, the board and My tasks.
 *  Invalid values in a pasted URL are dropped instead of breaking the page. */
export const taskFilterSearch = z.object({
  /** A user id, or "me". */
  assignee: z
    .union([z.literal("me"), z.uuid()])
    .optional()
    .catch(undefined),
  status: z
    .enum(["all", "open", ...Object.values(TaskStatus)])
    .optional()
    .catch(undefined),
  due: z.enum(["overdue", "today", "week"]).optional().catch(undefined),
  /** Only tasks with an open blocker. */
  blocked: z.literal(true).optional().catch(undefined),
  /** Meine Arbeit: one customer's or one project's tasks (ids). */
  customer: z.uuid().optional().catch(undefined),
  project: z.uuid().optional().catch(undefined),
  /** Meine Arbeit: only tasks you got in the last RECENT_DAYS days. */
  recent: z.literal(true).optional().catch(undefined),
})

/** How far back "new for me" looks. */
export const RECENT_DAYS = 7

export type TaskFilters = z.infer<typeof taskFilterSearch>
export type StatusFilter = NonNullable<TaskFilters["status"]>
export type DueFilter = NonNullable<TaskFilters["due"]>

/** Turns filters into list parameters. `defaultStatus` applies when the URL has none. */
export function toListParams(
  filters: TaskFilters,
  {
    meId,
    defaultStatus = "all",
    now = new Date(),
  }: {
    meId?: string
    defaultStatus?: StatusFilter
    now?: Date
  },
): ListTasksParams {
  const params: ListTasksParams = {}

  if (filters.assignee) {
    const id = filters.assignee === "me" ? meId : filters.assignee
    if (id) params.assignee_id = [id]
  }

  const status = filters.status ?? defaultStatus
  if (status === "open") params.status = OPEN
  else if (status !== "all") params.status = [status]

  switch (filters.due) {
    case "overdue":
      params.due_to = toIsoDate(addDays(now, -1))
      // Finished tasks are never overdue, unless a status was picked on purpose.
      if (filters.status === undefined || filters.status === "all") {
        params.status = OPEN
      }
      break
    case "today":
      params.due_from = today(now)
      params.due_to = today(now)
      break
    case "week":
      params.due_from = startOfWeek(now)
      params.due_to = endOfWeek(now)
      break
  }
  if (filters.blocked) params.blocked = true
  if (filters.customer) params.customer_id = filters.customer
  if (filters.project) params.project_id = filters.project
  // Who got it when only counts with an assignee (Meine Arbeit's is always you).
  if (filters.recent && params.assignee_id) {
    params.assigned_since = toIsoDate(addDays(now, -RECENT_DAYS))
  }
  return params
}

export function hasActiveFilters(filters: TaskFilters): boolean {
  return Boolean(
    filters.assignee ||
      filters.status ||
      filters.due ||
      filters.blocked ||
      filters.customer ||
      filters.project ||
      filters.recent,
  )
}
