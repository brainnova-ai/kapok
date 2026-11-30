import { useSyncExternalStore } from "react"

import { type TaskRead, TaskStatus } from "@/api/generated/model"
import { isOpen } from "@/features/tasks/status"

/* "Aufgabe erledigt": what the toast says after someone marks a task as Done, and the
   small store that tells the layout's DoneDrop to let Fauli drop in. */

/** How long Fauli hangs around (the `drop` animation, plus a little). */
export const DONE_DROP_MS = 4700
/** How long the toast with the undo stays. */
export const DONE_TOAST_MS = 5200

/** Whether a status change is a Done moment: to Done (not Closed) from anything else. */
export function isDoneMoment(before: TaskStatus, after: TaskStatus): boolean {
  return after === TaskStatus.done && before !== TaskStatus.done
}

export interface DoneSummary {
  /** Open tasks (Not started or In progress) still left in the task's project. */
  openLeft: number
  /** The task was the last one In progress in its project. */
  groupEmptied: boolean
}

/** The toast's subline facts, from the task as it was before and the project's open
 *  tasks after the change (the done task itself is skipped, should it still be listed). */
export function doneSummary(
  task: Pick<TaskRead, "id" | "status">,
  openTasks: Pick<TaskRead, "id" | "status">[],
): DoneSummary {
  const others = openTasks.filter(
    (other) => other.id !== task.id && isOpen(other.status),
  )
  return {
    openLeft: others.length,
    groupEmptied:
      task.status === TaskStatus.in_progress &&
      !others.some((other) => other.status === TaskStatus.in_progress),
  }
}

// The task last marked Done here and when, so its done icon (which often remounts, e.g.
// in the "Erledigt" group) can pop in with the tick, and no other task's.
let lastDone: { taskId: string; at: number } | null = null
const TICK_WINDOW_MS = 1500

export function markDoneNow(taskId: string, now = Date.now()) {
  lastDone = { taskId, at: now }
}

/** Takes the mark back (saving the change failed). */
export function unmarkDone(taskId: string) {
  if (lastDone?.taskId === taskId) lastDone = null
}

/** Whether the task's done icon appearing now belongs to a Done change made here a
 *  moment ago. */
export function doneJustNow(taskId: string, now = Date.now()): boolean {
  return (
    lastDone !== null &&
    lastDone.taskId === taskId &&
    now - lastDone.at < TICK_WINDOW_MS
  )
}

export interface DoneDropState {
  /** Changes with each drop, so a second Done restarts the animation. */
  id: number
  groupEmptied: boolean
}

let drop: DoneDropState | null = null
let nextId = 1
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

/** Lets Fauli drop in (DoneDrop, in the layout); returns the drop's id, to hide just it. */
export function showDoneDrop(groupEmptied: boolean): number {
  drop = { id: nextId++, groupEmptied }
  notify()
  return drop.id
}

/** Ends the drop (it ran out, or the change was undone). */
export function hideDoneDrop(id?: number) {
  if (drop === null || (id !== undefined && drop.id !== id)) return
  drop = null
  notify()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useDoneDrop(): DoneDropState | null {
  return useSyncExternalStore(subscribe, () => drop)
}
