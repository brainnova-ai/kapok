import type { TFunction } from "i18next"

import type {
  ActivityPlace,
  ActivityRead,
  ActivityTask,
  ActivityUser,
  CommentRead,
} from "@/api/generated/model"
import { TaskStatus } from "@/api/generated/model"
import { statusLabel } from "@/features/tasks/status"
import { formatDate, formatDuration } from "@/lib/format"

export type TimelineItem =
  | { type: "comment"; id: string; at: string; comment: CommentRead }
  | { type: "activity"; id: string; at: string; event: ActivityRead }

// Edits by the same person in quick succession (e.g. saving a description a few times)
// read as one change.
const MERGE_WINDOW_MS = 15 * 60 * 1000
const MERGEABLE = new Set<ActivityRead["kind"]>([
  "title",
  "description",
  "status",
  "start_date",
  "due_date",
  "billable",
  "category",
  "estimate",
  "waiting",
  "follow_up",
  "assignees",
  "blockers",
  "repeat",
])

/** Comments and task history in one list, oldest first. */
export function buildTimeline(
  comments: CommentRead[],
  events: ActivityRead[],
): TimelineItem[] {
  const items: TimelineItem[] = comments.map((comment) => ({
    type: "comment",
    id: comment.id,
    at: comment.created_at,
    comment,
  }))
  for (const event of events) {
    items.push({ type: "activity", id: event.id, at: event.created_at, event })
  }
  items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  return mergeActivity(items)
}

function mergeActivity(items: TimelineItem[]): TimelineItem[] {
  const merged: TimelineItem[] = []
  for (const item of items) {
    const previous = merged.at(-1)
    if (
      item.type === "activity" &&
      previous?.type === "activity" &&
      MERGEABLE.has(item.event.kind) &&
      previous.event.kind === item.event.kind &&
      previous.event.actor.id === item.event.actor.id &&
      previous.event.via === item.event.via &&
      Date.parse(item.at) - Date.parse(previous.at) <= MERGE_WINDOW_MS
    ) {
      const event = { ...item.event, old_value: previous.event.old_value }
      merged[merged.length - 1] = { ...item, event }
      // Changed and changed back: nothing left to show.
      if (
        item.event.kind !== "description" &&
        sameValue(event.old_value, event.new_value)
      ) {
        merged.pop()
      }
      continue
    }
    merged.push(item)
  }
  return merged
}

function sameValue(a: ActivityRead["old_value"], b: ActivityRead["new_value"]) {
  if (Array.isArray(a) && Array.isArray(b)) {
    // Places (moves) have no id; moves aren't merged, so a key is enough.
    const keys = (list: typeof a) =>
      list
        .map((item) => ("id" in item ? item.id : item.key))
        .sort()
        .join()
    return keys(a) === keys(b)
  }
  return a === b
}

function ids(list: { id: string }[]): string[] {
  return list.map((item) => item.id).sort()
}

function users(value: ActivityRead["old_value"]): ActivityUser[] {
  return Array.isArray(value)
    ? value.filter((item): item is ActivityUser => "name" in item)
    : []
}

function blockers(value: ActivityRead["old_value"]): ActivityTask[] {
  return Array.isArray(value)
    ? value.filter((item): item is ActivityTask => "key" in item)
    : []
}

function place(value: ActivityRead["old_value"]): ActivityPlace | null {
  return Array.isArray(value)
    ? (value.find((item): item is ActivityPlace => "project" in item) ?? null)
    : null
}

function text(value: ActivityRead["old_value"]): string | null {
  return typeof value === "string" ? value : null
}

function isStatus(value: string | null): value is TaskStatus {
  return (
    value !== null && Object.values(TaskStatus).includes(value as TaskStatus)
  )
}

/** What a change of a list (assignees, blockers) added and removed. */
function listChange<T extends { id: string }>(
  from: T[],
  to: T[],
): { added: T[]; removed: T[] } {
  const before = new Set(ids(from))
  const after = new Set(ids(to))
  return {
    added: to.filter((item) => !before.has(item.id)),
    removed: from.filter((item) => !after.has(item.id)),
  }
}

/** "A, B and C" in the UI language. */
function joined(words: string[], language: string): string {
  return new Intl.ListFormat(language, { type: "conjunction" }).format(words)
}

/** One line of task history, e.g. "Anna set the status from Not started to Done". */
export function activityText(
  t: TFunction,
  event: ActivityRead,
  language: string,
): string {
  const name =
    event.via === "claude"
      ? t("activity.viaClaude", { name: event.actor.name })
      : event.via === "github"
        ? t("activity.viaGithub", { name: event.actor.name })
        : event.actor.name
  const { old_value: from, new_value: to } = event
  // Every branch calls t() with a literal key, so i18next-cli sees them all.
  switch (event.kind) {
    case "created":
      if (text(to) === "repeat") return t("activity.createdByRepeat")
      // Taken over from another tool, with its creator and date.
      if (text(to) === "import") return t("activity.createdByImport", { name })
      return t("activity.created", { name })
    case "archived":
      return t("activity.archived", { name })
    case "restored":
      return t("activity.restored", { name })
    case "title":
      return t("activity.title", { name, value: text(to) ?? "" })
    case "description":
      return t("activity.description", { name })
    case "status": {
      const [before, after] = [text(from), text(to)]
      if (!isStatus(before) || !isStatus(after))
        return t("activity.statusUnknown", { name })
      return t("activity.status", {
        name,
        from: statusLabel(t, before),
        to: statusLabel(t, after),
      })
    }
    case "start_date": {
      const date = text(to)
      return date
        ? t("activity.startSet", { name, date: formatDate(date) })
        : t("activity.startCleared", { name })
    }
    case "due_date": {
      const date = text(to)
      return date
        ? t("activity.dueSet", { name, date: formatDate(date) })
        : t("activity.dueCleared", { name })
    }
    case "billable": {
      const value =
        to === true
          ? t("tasks.billable.yes")
          : to === false
            ? t("tasks.billable.no")
            : t("activity.billableInherit")
      return t("activity.billable", { name, value })
    }
    case "estimate":
      return typeof to === "number"
        ? t("activity.estimateSet", { name, value: formatDuration(to) })
        : t("activity.estimateCleared", { name })
    case "waiting": {
      const [before, after] = [text(from), text(to)]
      if (after === null) return t("activity.waitingEnded", { name })
      if (before === null)
        return after
          ? t("activity.waitingStartedNote", { name, note: after })
          : t("activity.waitingStarted", { name })
      return after
        ? t("activity.waitingNote", { name, note: after })
        : t("activity.waitingNoteCleared", { name })
    }
    case "category": {
      // Stored by name, as it was then.
      const after = text(to)
      return after
        ? t("activity.categorySet", { name, value: after })
        : t("activity.categoryCleared", { name })
    }
    case "follow_up": {
      const date = text(to)
      return date
        ? t("activity.followUpSet", { name, date: formatDate(date) })
        : t("activity.followUpCleared", { name })
    }
    case "repeat": {
      const after = text(to)
      if (after === null) return t("activity.repeatStopped", { name })
      return after === "weekly"
        ? t("activity.repeatWeekly", { name })
        : t("activity.repeatMonthly", { name })
    }
    case "assignees": {
      const { added, removed } = listChange(users(from), users(to))
      const userNames = (list: ActivityUser[]) =>
        joined(
          list.map((user) => user.name),
          language,
        )
      if (added.length > 0 && removed.length > 0) {
        return t("activity.assigneesChanged", {
          name,
          added: userNames(added),
          removed: userNames(removed),
        })
      }
      if (added.length > 0) {
        return t("activity.assigneesAdded", { name, users: userNames(added) })
      }
      return t("activity.assigneesRemoved", { name, users: userNames(removed) })
    }
    case "moved": {
      const [before, after] = [place(from), place(to)]
      if (before === null || after === null)
        return t("activity.movedUnknown", { name })
      const parent = `${after.parent_key} ${after.parent_title}`
      if (before.project !== after.project) {
        const names = { name, from: before.project, to: after.project }
        return after.parent_key
          ? t("activity.movedProjectUnder", {
              ...names,
              parent,
              key: before.key,
            })
          : t("activity.movedProject", { ...names, key: before.key })
      }
      return after.parent_key
        ? t("activity.movedUnder", { name, parent })
        : t("activity.movedTopLevel", { name })
    }
    case "blockers": {
      const { added, removed } = listChange(blockers(from), blockers(to))
      const taskKeys = (list: ActivityTask[]) =>
        joined(
          list.map((task) => task.key),
          language,
        )
      // `count` picks "the blocker" or "the blockers" (merged lines often hold several).
      if (added.length > 0 && removed.length > 0) {
        return t("activity.blockersChanged", {
          name,
          added: taskKeys(added),
          removed: taskKeys(removed),
          count: added.length,
        })
      }
      if (added.length > 0) {
        return t("activity.blockersAdded", {
          name,
          tasks: taskKeys(added),
          count: added.length,
        })
      }
      return t("activity.blockersRemoved", {
        name,
        tasks: taskKeys(removed),
        count: removed.length,
      })
    }
  }
}
