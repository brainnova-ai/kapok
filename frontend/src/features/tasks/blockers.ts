import type { TaskDetailRead, TaskLink, TaskRead } from "@/api/generated/model"

import { isOpen } from "./status"

/** The blockers that still block: those not done or closed yet, and none at all once the
 *  task itself is finished (it waits on nobody then). */
export function openBlockers(
  task: Pick<TaskRead, "status" | "blocked_by">,
): TaskLink[] {
  if (!isOpen(task.status)) return []
  return task.blocked_by.filter((blocker) => isOpen(blocker.status))
}

/** Tasks that can't become a blocker of `task`: itself, its blockers, and the tasks
 *  waiting on it directly (the backend also rejects longer circles). */
export function notPickable(
  task: Pick<TaskDetailRead, "id" | "blocked_by" | "blocks">,
): string[] {
  return [
    task.id,
    ...task.blocked_by.map((blocker) => blocker.id),
    ...task.blocks.map((blocked) => blocked.id),
  ]
}
