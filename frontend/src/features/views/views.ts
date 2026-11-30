import type { TFunction } from "i18next"

import type {
  SavedViewRead,
  UserRead,
  ViewFilters,
} from "@/api/generated/model"
import type { TaskFilters } from "@/features/tasks/filters"
import { statusLabel } from "@/features/tasks/status"

/** A list's URL search as a favorite saves it: the task filters, and on the project page
 *  the layout (chat and notes aren't lists, so they're never saved). */
export type ViewSearch = TaskFilters & {
  view?: "list" | "board" | "chat" | "gantt" | "notes"
}

/** The filters to save: only the set ones, and the list layout (the default) left out, so
 *  "nothing set" and "list" compare equal. */
export function toFilters(search: ViewSearch): ViewFilters {
  const filters: ViewFilters = {}
  if (search.assignee) filters.assignee = search.assignee
  if (search.status) filters.status = search.status
  if (search.due) filters.due = search.due
  if (search.blocked) filters.blocked = true
  if (search.customer) filters.customer = search.customer
  if (search.project) filters.project = search.project
  if (search.recent) filters.recent = true
  if (search.view === "board" || search.view === "gantt")
    filters.view = search.view
  return filters
}

/** The search to open a favorite with. */
export function toSearch(filters: ViewFilters): ViewSearch {
  const search: ViewSearch = {}
  if (filters.assignee) search.assignee = filters.assignee
  if (filters.status) search.status = filters.status
  if (filters.due) search.due = filters.due
  if (filters.blocked) search.blocked = true
  if (filters.customer) search.customer = filters.customer
  if (filters.project) search.project = filters.project
  if (filters.recent) search.recent = true
  if (filters.view === "board" || filters.view === "gantt")
    search.view = filters.view
  return search
}

function key(filters: ViewFilters): string {
  const set = toFilters(toSearch(filters))
  return JSON.stringify(
    Object.entries(set).sort(([a], [b]) => a.localeCompare(b)),
  )
}

/** The favorite whose filters are exactly the current ones, if any. */
export function matchingView(
  views: SavedViewRead[],
  search: ViewSearch,
): SavedViewRead | undefined {
  const current = key(toFilters(search))
  return views.find((view) => key(view.filters) === current)
}

/** A favorite's filters in a few words, e.g. "Lea · Offen · Board". */
export function filterSummary(
  t: TFunction,
  filters: ViewFilters,
  users: UserRead[],
  /** To name a saved customer or project. */
  names: {
    customers?: { id: string; name: string }[]
    projects?: { id: string; name: string }[]
  } = {},
): string {
  const parts: string[] = []
  if (filters.assignee === "me") parts.push(t("tasks.filters.me"))
  else if (filters.assignee) {
    const user = users.find((u) => u.id === filters.assignee)
    parts.push(user ? user.name : t("views.unknownPerson"))
  }
  if (filters.status === "all") parts.push(t("tasks.filters.allStatuses"))
  else if (filters.status === "open") parts.push(t("tasks.filters.open"))
  else if (filters.status) parts.push(statusLabel(t, filters.status))
  if (filters.due === "overdue") parts.push(t("tasks.filters.overdue"))
  if (filters.due === "today") parts.push(t("tasks.filters.today"))
  if (filters.due === "week") parts.push(t("tasks.filters.week"))
  if (filters.blocked) parts.push(t("views.blocked"))
  if (filters.customer) {
    parts.push(
      names.customers?.find((c) => c.id === filters.customer)?.name ??
        t("tasks.filters.customer"),
    )
  }
  if (filters.project) {
    parts.push(
      names.projects?.find((p) => p.id === filters.project)?.name ??
        t("tasks.filters.project"),
    )
  }
  if (filters.recent) parts.push(t("tasks.filters.recent"))
  if (filters.view === "board") parts.push(t("projects.views.board"))
  if (filters.view === "gantt") parts.push(t("projects.views.gantt"))
  return parts.length ? parts.join(" · ") : t("views.noFilters")
}
