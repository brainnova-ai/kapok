import type { TFunction } from "i18next"
import { useEffect, useState } from "react"

import type {
  ProjectHit,
  SearchEverythingParams,
  TaskHit,
  TaskRead,
} from "@/api/generated/model"
import { inMyWorkOrder } from "@/features/tasks/grouping"
import { createFlag } from "@/lib/flag"

/** Where the palette is: the start (filters, actions, search), or a step of an action. */
export type Step =
  | { kind: "root" }
  | { kind: "timer" }
  | { kind: "log" }
  | { kind: "newTask" }
  | { kind: "newTaskTitle"; project: PaletteProject }

/** A project to pick in the palette: a search hit, or one of all projects listed before
 *  anything is typed (those may have no customer). */
export type PaletteProject = Pick<
  ProjectHit,
  "id" | "key" | "name" | "color" | "is_template"
> & { customer: ProjectHit["customer"] | null }

export const ROOT: Step = { kind: "root" }

/** Where Backspace in an empty field goes: back to the project from a new task's title,
 *  otherwise to the start. */
export function previousStep(step: Step): Step {
  return step.kind === "newTaskTitle" ? { kind: "newTask" } : ROOT
}

/** Narrows the search: kinds of results, or only tasks assigned to me. None = everything. */
export type Filter = "mine" | "tasks" | "projects" | "customers"
export type Kind = "tasks" | "projects" | "customers"
const KINDS: Kind[] = ["tasks", "projects", "customers"]

export function toggled(
  filters: ReadonlySet<Filter>,
  filter: Filter,
): ReadonlySet<Filter> {
  const next = new Set(filters)
  if (!next.delete(filter)) next.add(filter)
  return next
}

/** The kinds of results a step lists. At the start, no type filter shows every kind;
 *  "Mir zugewiesen" is about tasks, so it implies them. */
export function shownKinds(
  step: Step,
  filters: ReadonlySet<Filter>,
): ReadonlySet<Kind> {
  switch (step.kind) {
    case "timer":
    case "log":
      return new Set(["tasks"])
    case "newTask":
      return new Set(["projects"])
    case "newTaskTitle":
      return new Set()
    case "root": {
      const chosen = KINDS.filter((kind) => filters.has(kind))
      const mine = filters.has("mine")
      if (chosen.length === 0) return new Set(mine ? ["tasks"] : KINDS)
      return new Set(mine ? [...chosen, "tasks"] : chosen)
    }
  }
}

/** "Mir zugewiesen" applies to every step; a timer only starts on unfinished tasks. */
export function searchParams(
  step: Step,
  q: string,
  filters: ReadonlySet<Filter>,
): SearchEverythingParams {
  return {
    q,
    ...(filters.has("mine") && { mine: true }),
    ...(step.kind === "timer" && { open_only: true }),
  }
}

/** Whether a step lists your own open tasks until the search starts (two characters):
 *  a timer or a time entry is usually for something you're working on. */
export function suggestsMyTasks(step: Step, typed: string): boolean {
  return (step.kind === "timer" || step.kind === "log") && typed.length < 2
}

const SUGGESTED = 8

/** The suggested tasks, in My work's order: overdue and due soon first, paused ones last. */
export function suggestedTasks(
  tasks: readonly TaskRead[],
  now = new Date(),
): TaskHit[] {
  return inMyWorkOrder(tasks, now)
    .slice(0, SUGGESTED)
    .map((task) => ({
      task: { id: task.id, key: task.key, title: task.title },
      parent: task.parent,
      project: task.project,
      status: task.status,
      matched: "title",
      snippet: null,
    }))
}

export type PaletteMessage = "typeToSearch" | "loading" | "empty"

/** What the list says when it lists nothing: in an action's step, to type more; then that
 *  it is searching, until the results for the typed text are in; then that nothing was
 *  found. `typed` is the trimmed input, `query` what the results are for. */
export function paletteMessage({
  step,
  typed,
  query,
  waiting,
  listed,
}: {
  step: Step
  typed: string
  query: string
  waiting: boolean
  listed: number
}): PaletteMessage | null {
  if (step.kind === "newTaskTitle" || listed > 0) return null
  if (typed.length < 2) return step.kind === "root" ? null : "typeToSearch"
  if (query !== typed || waiting) return "loading"
  return "empty"
}

// Whether the command palette is open: shared by the header button, the Ctrl+K
// shortcut and the palette itself.
const paletteFlag = createFlag()
// Where the next opening starts (a shortcut can skip straight to an action).
let startStep: Step = ROOT

export function setPaletteOpen(next: boolean) {
  if (!next) startStep = ROOT
  paletteFlag.set(next)
}

/** Opens the palette at `step` (e.g. "new task" from the `c` shortcut). */
export function openPalette(step: Step = ROOT) {
  startStep = step
  setPaletteOpen(true)
}

/** The step the palette opens at. It stays until the palette closes, so reading it twice
 *  (React runs effects twice in development) gives the same step. */
export function paletteStartStep(): Step {
  return startStep
}

export const usePaletteOpen = paletteFlag.use

/** `value`, but only once it stopped changing for `delay` ms (for search as you type). */
export function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}

/** The keys that open the palette, for the search button and the shortcut overview:
 *  ⌘ on a Mac, otherwise the translated Ctrl ("Strg" in German). */
export function searchShortcutKeys(t: TFunction): string[] {
  const mac = /Mac|iPhone|iPad/.test(navigator.userAgent)
  return [mac ? "⌘" : t("shortcuts.keys.ctrl"), "K"]
}
