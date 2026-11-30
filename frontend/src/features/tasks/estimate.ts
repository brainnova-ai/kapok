import { updateTaskBodyEstimateMinutesOneMax as ESTIMATE_MAX } from "@/api/generated/zod/tasks/tasks.zod"
import { parseDuration } from "@/lib/format"

export { ESTIMATE_MAX }

export type EstimateInput =
  | { minutes: number | null }
  | { error: "invalid" | "tooLarge" }

/** A duration as typed ("4", "1:30", "1,5", "45m", like time entries; empty clears
 *  the estimate) into whole minutes. */
export function parseEstimate(input: string): EstimateInput {
  const minutes = parseDuration(input)
  if (Number.isNaN(minutes)) return { error: "invalid" }
  if (minutes !== null && minutes > ESTIMATE_MAX) return { error: "tooLarge" }
  return { minutes }
}

type EstimatedTask = {
  parent: unknown
  project: { is_template: boolean }
  estimate_minutes: number | null
  subtask_estimate_minutes: number
}

export type EstimateProblem =
  | Extract<EstimateInput, { error: unknown }>["error"]
  | "belowSubtasks"
  | "overParent"

export type EstimateCheck =
  | { error: EstimateProblem }
  /** `confirm`: the change touches a top-level task's estimate, usually what was
   *  sold, so it's asked about first (not in templates, which aren't sold). */
  | { minutes: number | null; changed: boolean; confirm: boolean }

/** What of the parent's estimate its subtasks haven't taken yet, leaving `subtask`'s
 *  own out; empty when the parent has none (no limit). */
export function parentEstimateLeft(
  parent: EstimatedTask,
  subtask?: EstimatedTask,
): number | null {
  if (parent.estimate_minutes === null) return null
  const others =
    parent.subtask_estimate_minutes - (subtask?.estimate_minutes ?? 0)
  return parent.estimate_minutes - others
}

/** A typed estimate for `task`, checked like the backend does: a parent's covers its
 *  subtasks', so theirs together can't go over it. Where they already are (imported that
 *  way), only a change that takes them further over is refused, so it can be fixed step
 *  by step. `parent`: the subtask's parent, when at hand (otherwise the backend still
 *  refuses). */
export function checkEstimate(
  task: EstimatedTask,
  input: string,
  parent?: EstimatedTask,
): EstimateCheck {
  const parsed = parseEstimate(input)
  if ("error" in parsed) return parsed
  const { minutes } = parsed
  const topLevel = task.parent === null
  const before = task.estimate_minutes
  if (
    minutes !== null &&
    topLevel &&
    minutes < task.subtask_estimate_minutes &&
    (before === null || minutes < before)
  )
    return { error: "belowSubtasks" }
  const left = parent ? parentEstimateLeft(parent, task) : null
  if (
    minutes !== null &&
    left !== null &&
    minutes > left &&
    minutes > (before ?? 0)
  )
    return { error: "overParent" }
  const changed = minutes !== task.estimate_minutes
  return {
    minutes,
    changed,
    confirm:
      changed &&
      topLevel &&
      !task.project.is_template &&
      task.estimate_minutes !== null,
  }
}
