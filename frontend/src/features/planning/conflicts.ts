import type { TFunction } from "i18next"

import type {
  BudgetPlan,
  TaskRef,
  UserRef,
  WorkloadCell,
  WorkloadConflict,
  WorkloadConflicts,
  WorkloadSuggestion,
} from "@/api/generated/model"
import { shiftMonth } from "@/features/team/calendar"
import { addDays } from "@/lib/dates"
import {
  formatBalance,
  formatDayMonth,
  formatDuration,
  formatMonthLong,
  parseIsoDate,
  toIsoDate,
} from "@/lib/format"

import { loadLabel, NOBODY, UNDATED, weekLabel, type Zoom } from "./planning"

/** A cell of the matrix: a row (a person, a project, or both for a sub-row) and a
 *  column (a week's Monday, a month's 1st, or UNDATED). Missing parts match any. */
export interface CellRef {
  /** A person's id, or NOBODY. */
  personId?: string
  projectId?: string
  column: string
}

/** Identifies a conflict in the panel: its person (or NOBODY) and week. */
export function conflictKey(conflict: WorkloadConflict): string {
  return `${conflict.person_id ?? NOBODY}|${conflict.week}`
}

/** The conflicts and budgets the plan goes over: the plan has them without suggestions,
 *  the conflicts query with them. */
export type ConflictsSummary = Pick<WorkloadConflicts, "conflicts" | "budgets">

/** What the header's badge counts: over-planned weeks and budgets the plan goes over
 *  (undated work isn't a conflict). */
export function conflictCount(conflicts: ConflictsSummary | undefined): number {
  return conflicts ? conflicts.conflicts.length + conflicts.budgets.length : 0
}

/** The columns a week shows in: itself, or the months it touches. */
export function weekColumns(week: string, zoom: Zoom): string[] {
  if (zoom === "weeks") return [week]
  const sunday = toIsoDate(addDays(parseIsoDate(week), 6))
  return [...new Set([shiftMonth(week, 0), shiftMonth(sunday, 0)])]
}

/** The conflict behind a red cell: the first in its column for its person, with work of
 *  its project. Nobody's weeks aren't red, so only people's conflicts count. */
export function conflictAt(
  conflicts: ConflictsSummary | undefined,
  cell: CellRef,
  zoom: Zoom,
): WorkloadConflict | undefined {
  if (!conflicts || cell.column === UNDATED) return undefined
  return conflicts.conflicts.find(
    (conflict) =>
      conflict.person_id !== null &&
      (cell.personId === undefined || conflict.person_id === cell.personId) &&
      weekColumns(conflict.week, zoom).includes(cell.column) &&
      (cell.projectId === undefined ||
        conflict.items.some((item) => item.project_id === cell.projectId)),
  )
}

/** Names for the texts: people, tasks and projects by id. */
export interface Names {
  people: Map<string, UserRef>
  tasks: Map<string, TaskRef>
}

function personName(t: TFunction, names: Names, id: string | null): string {
  return id === null
    ? t("tasks.unassigned")
    : (names.people.get(id)?.name ?? t("tasks.unassigned"))
}

/** "KW 44 · Anna · 52:00 / 40:00 h (+12:00 h)", or for nobody's work "KW 44 · Nicht
 *  zugewiesen · 30:00 h, frei 20:00 h (+10:00 h)". */
export function conflictTitle(
  t: TFunction,
  names: Names,
  conflict: WorkloadConflict,
): string {
  const values = {
    week: weekLabel(conflict.week, t),
    overflow: formatBalance(conflict.overflow_minutes),
  }
  return conflict.person_id === null
    ? t("planning.conflicts.nobody", {
        ...values,
        minutes: formatDuration(conflict.minutes),
        free: formatDuration(conflict.capacity_minutes),
      })
    : t("planning.conflicts.person", {
        ...values,
        person: personName(t, names, conflict.person_id),
        load: loadLabel(conflict.minutes, conflict.capacity_minutes),
      })
}

/** "Budget im Oktober: geplant 52:00 h, übrig 40:00 h (+12:00 h)" */
export function budgetTitle(t: TFunction, budget: BudgetPlan): string {
  const values = {
    planned: formatDuration(budget.planned_minutes),
    left: formatDuration(Math.max(0, budget.left_minutes)),
    overflow: formatBalance(
      budget.planned_minutes - Math.max(0, budget.left_minutes),
    ),
  }
  return budget.month === null
    ? t("planning.conflicts.budgetTotal", values)
    : t("planning.conflicts.budgetMonth", {
        ...values,
        month: formatMonthLong(budget.month),
      })
}

/** What a suggestion changes, in words: "ACME-42 fällig am 07.11. statt 31.10." */
export function changeText(
  t: TFunction,
  names: Names,
  suggestion: WorkloadSuggestion,
): string {
  const task = names.tasks.get(suggestion.task_id)?.key ?? ""
  const day = (value: string | null) => (value ? formatDayMonth(value) : "")
  switch (suggestion.move) {
    case "postpone":
      return t("planning.conflicts.change.postpone", {
        task,
        to: day(suggestion.new_due_date),
        from: day(suggestion.due_date),
      })
    case "pull_forward":
      return t("planning.conflicts.change.pullForward", {
        task,
        to: day(suggestion.new_start_date),
        from: day(suggestion.start_date),
      })
    case "hand_over":
      return suggestion.removed_person_id === null
        ? t("planning.conflicts.change.join", {
            task,
            to: personName(t, names, suggestion.added_person_id),
          })
        : t("planning.conflicts.change.handOver", {
            task,
            to: personName(t, names, suggestion.added_person_id),
            from: personName(t, names, suggestion.removed_person_id),
          })
    case "schedule":
      // It may also set a start date, so the work lands in that week.
      return "start_date" in suggestion.patch
        ? t("planning.conflicts.change.scheduleWithStart", {
            task,
            start: day(suggestion.new_start_date),
            to: day(suggestion.new_due_date),
          })
        : t("planning.conflicts.change.schedule", {
            task,
            to: day(suggestion.new_due_date),
          })
    case "assign":
      return t("planning.conflicts.change.assign", {
        task,
        to: personName(t, names, suggestion.added_person_id),
      })
  }
}

/** The cells after a suggestion: "KW 44: 40:00 / 40:00 h, KW 45: 36:00 / 40:00 h". The
 *  cells of `personId` (the conflict's) come first; anyone else's follow, each person
 *  named once: "… · Ben KW 44: 12:00 / 40:00 h, KW 45: 8:00 / 40:00 h". */
export function resultText(
  t: TFunction,
  names: Names,
  cells: WorkloadCell[],
  personId: string | null | undefined,
): string {
  const groups = new Map<string, WorkloadCell[]>()
  const own = (cell: WorkloadCell) => cell.person_id === personId
  for (const cell of [...cells.filter(own), ...cells.filter((c) => !own(c))]) {
    const key = cell.person_id ?? NOBODY
    groups.set(key, [...(groups.get(key) ?? []), cell])
  }
  return [...groups.values()]
    .map((group) =>
      group
        .map((cell, index) => {
          const week = weekLabel(cell.week, t)
          if (cell.person_id === null)
            return t("planning.conflicts.result.nobody", {
              week,
              minutes: formatDuration(cell.minutes),
              free: formatDuration(cell.capacity_minutes),
            })
          const load = loadLabel(cell.minutes, cell.capacity_minutes)
          return own(cell) || index > 0
            ? t("planning.conflicts.result.cell", { week, load })
            : t("planning.conflicts.result.person", {
                week,
                load,
                person: personName(t, names, cell.person_id),
              })
        })
        .join(", "),
    )
    .join(" · ")
}

/** The toast after applying: "ACME-42 verschoben". */
export function appliedText(
  t: TFunction,
  names: Names,
  suggestion: WorkloadSuggestion,
): string {
  const task = names.tasks.get(suggestion.task_id)?.key ?? ""
  switch (suggestion.move) {
    case "postpone":
      return t("planning.conflicts.applied.postpone", { task })
    case "pull_forward":
      return t("planning.conflicts.applied.pullForward", { task })
    case "hand_over":
      return t("planning.conflicts.applied.handOver", { task })
    case "schedule":
      return t("planning.conflicts.applied.schedule", { task })
    case "assign":
      return t("planning.conflicts.applied.assign", { task })
  }
}
