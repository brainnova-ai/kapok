import {
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type { TaskRead } from "@/api/generated/model"

import { type BarEdit, shapeDates } from "./GanttBar"
import {
  changedDates,
  daysBetween,
  dragged,
  drawn,
  type GanttScale,
  type GanttShape,
  type Grip,
  type TaskDates,
  taskShape,
} from "./gantt"
import { useTaskMutations } from "./useTaskMutations"

/** How far the pointer goes (px) before pressing a bar is a drag rather than a click. */
const DRAG_THRESHOLD = 4
/** Arrow keys pressed in a row are saved as one change, this long after the last. */
const KEY_SAVE_DELAY = 600
/** Within this distance (px) of the timeline's edges, a drag scrolls it. */
const SCROLL_EDGE = 40

type Pending = ReadonlyMap<string, TaskDates>

/**
 * Dates shown instead of the saved ones while they're dragged, typed or saving, by task id
 * (the chart builds its model from the tasks with these dates). A save keeps them on screen
 * until it settles, so the bar doesn't jump back; after an error (toasted by `updateTask`)
 * the saved dates return.
 */
export function usePendingDates() {
  const { updateTask } = useTaskMutations()
  const [pending, setPending] = useState<Pending>(new Map())
  // Per task, the save in flight: the next one waits for it, so they arrive in order.
  const saving = useRef(new Map<string, Promise<unknown>>())

  function show(taskId: string, dates: TaskDates) {
    setPending((current) => new Map(current).set(taskId, dates))
  }

  /** Back to the saved dates; with `dates`, only if nothing newer replaced them. */
  function drop(taskId: string, dates?: TaskDates) {
    setPending((current) => {
      if (!current.has(taskId)) return current
      if (dates && current.get(taskId) !== dates) return current
      const next = new Map(current)
      next.delete(taskId)
      return next
    })
  }

  /** Saves the dates that differ from `before`, showing `dates` until the save settles.
   *  False if saving failed. */
  async function save(
    taskId: string,
    before: TaskDates,
    dates: TaskDates,
  ): Promise<boolean> {
    if (Object.keys(changedDates(before, dates)).length === 0) {
      drop(taskId, dates)
      return true
    }
    const queued = saving.current.get(taskId)
    // `before` assumes the save in flight goes through. If it fails, only the newer changes
    // would arrive: queued behind one, both dates go, so the server gets what's shown.
    const changes = queued
      ? { start_date: dates.start_date, due_date: dates.due_date }
      : changedDates(before, dates)
    const previous = queued ?? Promise.resolve()
    const saved = previous.then(() => updateTask(taskId, changes))
    saving.current.set(taskId, saved)
    const result = await saved
    if (saving.current.get(taskId) === saved) saving.current.delete(taskId)
    // updateTask has refetched the tasks, but React Query hands them to the chart a tick
    // later: dropping the dates now would show the old ones for a frame.
    setTimeout(() => drop(taskId, dates), 0)
    return result !== undefined
  }

  return { pending, show, drop, save }
}

export type PendingDates = ReturnType<typeof usePendingDates>

interface Drag {
  task: Pick<TaskRead, "id" | "key">
  /** The middle or an end of a bar; "create" draws dates on an undated track. */
  grip: Grip | "create"
  pointerId: number
  /** Holds the pointer capture. */
  element: HTMLElement
  /** The row's track: positions are read from it. */
  track: HTMLElement
  /** The dates on screen when the drag began (maybe still saving from the last one). */
  before: TaskDates
  /** The pending dates the drag replaced: shown again when it's cancelled. */
  restore: TaskDates | undefined
  /** The range's first day when the drag began, and the pointer's position in days from
   *  it: a range that grows while dragging doesn't throw the bar off. */
  origin: string
  at: number
  /** The day the pointer went down on, for "create". */
  fromDay: string
  startX: number
  lastX: number
  /** Past the threshold: a drag, not a click. */
  active: boolean
  dates: TaskDates
  onEscape: (event: KeyboardEvent) => void
  onLost: (event: PointerEvent) => void
}

interface KeyEdit {
  before: TaskDates
  restore: TaskDates | undefined
  dates: TaskDates
  timer: ReturnType<typeof setTimeout>
}

/**
 * Editing dates in the chart. On a bar, the middle takes a drag to move it, the ends one to
 * change start or due; on an undated track, a drag (or a click) gives the task dates. All
 * snap to whole days. Keys on a focused bar: ←/→ move it by a day, with Shift the due date,
 * with Alt the start date; Enter saves and opens the task, Escape undoes unsaved keys and
 * cancels a drag, Delete (or the bar's menu, `BarEdit.clear`) removes both dates. Changes are announced in `announcement` (an aria-live region).
 *
 * `bar()` and `track()` give the handlers; the pointer is captured by the pressed element,
 * so everything else (a linking drag from a connector dot, say) must stop its pointerdown
 * from reaching the bar.
 */
export function useGanttEditing({
  scale,
  readOnly,
  edits,
  container,
  labels,
}: {
  scale: GanttScale
  readOnly: boolean
  edits: PendingDates
  /** The scroll container, scrolled when a drag nears its edges. */
  container: RefObject<HTMLElement | null>
  /** The sticky label column, which covers the container's left part. */
  labels: RefObject<HTMLElement | null>
}) {
  const { t } = useTranslation()
  const describedBy = useId()
  const [announcement, setAnnouncement] = useState("")
  const drag = useRef<Drag | null>(null)
  const keyEdits = useRef(new Map<string, KeyEdit>())
  const clickAfterDrag = useRef(false)
  const frame = useRef(0)
  // Auto-scrolling updates the drag between events, with the latest scale.
  const currentScale = useRef(scale)
  useLayoutEffect(() => {
    currentScale.current = scale
  })

  const datesText = (dates: TaskDates) => shapeDates(t, taskShape(dates))
  const announceChange = (key: string, dates: TaskDates) =>
    setAnnouncement(t("tasks.gantt.changed", { key, dates: datesText(dates) }))

  function begin(
    event: React.PointerEvent<HTMLElement>,
    task: TaskRead,
    grip: Grip | "create",
  ) {
    // Mouse and pen only: on a touch screen a swipe over the chart scrolls it, and a tap
    // opens the task (where its dates change).
    if (event.button !== 0 || event.pointerType === "touch" || drag.current)
      return
    const element = event.currentTarget
    const track = element.closest<HTMLElement>("[data-track]")
    if (!track) return
    // No text selection while dragging (and no focus: the bar takes it below).
    event.preventDefault()
    clickAfterDrag.current = false
    flush(task.id)
    const x = event.clientX - track.getBoundingClientRect().left
    const before = { start_date: task.start_date, due_date: task.due_date }
    const fromDay = scale.day(x)
    const current: Drag = {
      task,
      grip,
      pointerId: event.pointerId,
      element,
      track,
      before,
      restore: edits.pending.get(task.id),
      origin: scale.day(0),
      at: x / scale.pxPerDay,
      fromDay,
      startX: event.clientX,
      lastX: event.clientX,
      // Pressing an empty track already sets a day.
      active: grip === "create",
      dates: grip === "create" ? drawn(fromDay, fromDay) : before,
      onEscape: (keyEvent) => {
        if (keyEvent.key !== "Escape") return
        keyEvent.preventDefault()
        cancel()
      },
      // A bar removed mid-drag (a live update took its row away) loses the capture without
      // telling React: the browser reports it to the document instead.
      onLost: (lostEvent) => {
        if (lostEvent.pointerId === event.pointerId && !element.isConnected)
          cancel()
      },
    }
    drag.current = current
    element.setPointerCapture(event.pointerId)
    window.addEventListener("keydown", current.onEscape)
    document.addEventListener("lostpointercapture", current.onLost)
    if (grip === "create") edits.show(task.id, current.dates)
  }

  function update(clientX: number) {
    const current = drag.current
    if (!current) return
    current.lastX = clientX
    if (!current.active) {
      if (Math.abs(clientX - current.startX) < DRAG_THRESHOLD) return
      current.active = true
    }
    const scale = currentScale.current
    const x = clientX - current.track.getBoundingClientRect().left
    let dates: TaskDates
    if (current.grip === "create") {
      dates = drawn(current.fromDay, scale.day(x))
    } else {
      const at = daysBetween(current.origin, scale.day(0)) + x / scale.pxPerDay
      dates = dragged(
        current.before,
        current.grip,
        Math.round(at - current.at) || 0,
      )
    }
    if (
      dates.start_date !== current.dates.start_date ||
      dates.due_date !== current.dates.due_date
    ) {
      current.dates = dates
      edits.show(current.task.id, dates)
    }
    autoScroll()
  }

  /** Near the visible timeline's left or right edge, scrolls it on each frame while the
   *  drag stays there. */
  function autoScroll() {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    const current = drag.current
    const element = container.current
    if (!current?.active || !element) return
    const box = element.getBoundingClientRect()
    // Not laid out (tests).
    if (box.width === 0) return
    const left = box.left + (labels.current?.offsetWidth ?? 0) + SCROLL_EDGE
    const right = box.right - SCROLL_EDGE
    const by =
      current.lastX < left
        ? Math.max(current.lastX - left, -SCROLL_EDGE)
        : current.lastX > right
          ? Math.min(current.lastX - right, SCROLL_EDGE)
          : 0
    if (by === 0) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      element.scrollLeft += by / 4
      // The timeline moved under the pointer.
      update(current.lastX)
    })
  }

  function stop(): Drag | null {
    const current = drag.current
    if (!current) return null
    drag.current = null
    cancelAnimationFrame(frame.current)
    frame.current = 0
    window.removeEventListener("keydown", current.onEscape)
    document.removeEventListener("lostpointercapture", current.onLost)
    if (current.element.hasPointerCapture(current.pointerId)) {
      current.element.releasePointerCapture(current.pointerId)
    }
    return current
  }

  function end(event: React.PointerEvent<HTMLElement>) {
    if (!isDragOf(event)) return
    update(event.clientX)
    const current = stop()
    // Without moving, a press on a bar is a click: it opens the task.
    if (!current?.active) return
    clickAfterDrag.current = current.grip !== "create"
    announceChange(current.task.key, current.dates)
    void edits.save(current.task.id, current.before, current.dates)
  }

  function cancel() {
    const current = stop()
    if (!current) return
    clickAfterDrag.current = current.grip !== "create"
    if (!current.active) return
    if (current.restore) edits.show(current.task.id, current.restore)
    else edits.drop(current.task.id)
    setAnnouncement(t("tasks.gantt.cancelled", { key: current.task.key }))
  }

  const isDragOf = (event: React.PointerEvent<HTMLElement>) =>
    drag.current?.element === event.currentTarget &&
    drag.current.pointerId === event.pointerId

  const pointerHandlers = {
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (isDragOf(event)) update(event.clientX)
    },
    onPointerUp: end,
    onPointerCancel: (event: React.PointerEvent<HTMLElement>) => {
      if (isDragOf(event)) cancel()
    },
    // Taken away (not released by `stop`): the drag is over.
    onLostPointerCapture: (event: React.PointerEvent<HTMLElement>) => {
      if (isDragOf(event)) cancel()
    },
  }

  function keyDown(event: React.KeyboardEvent<HTMLElement>, task: TaskRead) {
    clickAfterDrag.current = false
    if (event.key === "Enter") {
      flush(task.id)
      return
    }
    if (event.key === "Escape") {
      revert(task)
      return
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      if (drag.current) return
      event.preventDefault()
      void clear(task)
      return
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    if (event.ctrlKey || event.metaKey || drag.current) return
    // Also keeps Alt+← from going back in the browser's history.
    event.preventDefault()
    const shown = { start_date: task.start_date, due_date: task.due_date }
    const grip: Grip = event.shiftKey ? "due" : event.altKey ? "start" : "move"
    const dates = dragged(shown, grip, event.key === "ArrowLeft" ? -1 : 1)
    // A resize that the other end stops.
    if (
      dates.start_date === shown.start_date &&
      dates.due_date === shown.due_date
    )
      return
    const edit = keyEdits.current.get(task.id)
    if (edit) clearTimeout(edit.timer)
    keyEdits.current.set(task.id, {
      before: edit?.before ?? shown,
      restore: edit ? edit.restore : edits.pending.get(task.id),
      dates,
      timer: setTimeout(() => flush(task.id), KEY_SAVE_DELAY),
    })
    edits.show(task.id, dates)
    announceChange(task.key, dates)
    // Keep the moved bar in view (its scroll margins clear the sticky column and header).
    const element = event.currentTarget
    requestAnimationFrame(() =>
      element.scrollIntoView?.({ block: "nearest", inline: "nearest" }),
    )
  }

  /** Saves the keys pressed on a bar so far. */
  function flush(taskId: string) {
    const edit = keyEdits.current.get(taskId)
    if (!edit) return
    clearTimeout(edit.timer)
    keyEdits.current.delete(taskId)
    void edits.save(taskId, edit.before, edit.dates)
  }

  function revert(task: TaskRead) {
    const edit = keyEdits.current.get(task.id)
    if (!edit) return
    clearTimeout(edit.timer)
    keyEdits.current.delete(task.id)
    if (edit.restore) edits.show(task.id, edit.restore)
    else edits.drop(task.id)
    setAnnouncement(t("tasks.gantt.cancelled", { key: task.key }))
  }

  /** Removes the task's dates; the toast can put them back. Unsaved keys are dropped. */
  async function clear(task: TaskRead) {
    const edit = keyEdits.current.get(task.id)
    if (edit) {
      clearTimeout(edit.timer)
      keyEdits.current.delete(task.id)
    }
    const before = edit?.before ?? {
      start_date: task.start_date,
      due_date: task.due_date,
    }
    const none = { start_date: null, due_date: null }
    if (!(await edits.save(task.id, before, none))) return
    toast.success(t("tasks.gantt.cleared", { key: task.key }), {
      action: {
        label: t("actions.undo"),
        onClick: () => void edits.save(task.id, none, before),
      },
    })
  }

  // Leaving the chart saves what the keys changed and ends a drag.
  const leave = useRef(() => {})
  useLayoutEffect(() => {
    leave.current = () => {
      stop()
      for (const taskId of [...keyEdits.current.keys()]) flush(taskId)
    }
  })
  useEffect(() => () => leave.current(), [])

  return {
    announcement,
    /** The keyboard instructions' id, for the element that holds them. */
    describedBy,
    /** Handlers for a task's bar (not a summary bracket); none when read-only. */
    bar(task: TaskRead): BarEdit | undefined {
      if (readOnly) return undefined
      return {
        describedBy,
        handlers: {
          ...pointerHandlers,
          onPointerDown: (event) => {
            // A press starts afresh: a long press's menu may have left no click to consume.
            clickAfterDrag.current = false
            const grip = (event.target as HTMLElement).closest<HTMLElement>(
              "[data-grip]",
            )?.dataset.grip
            begin(
              event,
              task,
              grip === "start" || grip === "due" ? grip : "move",
            )
            // `begin` kept the browser from focusing it; the keys work on it afterwards.
            // No ring, like any click.
            event.currentTarget.focus({
              preventScroll: true,
              focusVisible: false,
            })
          },
          onKeyDown: (event) => keyDown(event, task),
          onBlur: () => flush(task.id),
        },
        clear: () => void clear(task),
        menuOpened: (event) => {
          // Lifting the finger after a long press clicks: that click doesn't open the task.
          if (event.type === "touchstart") clickAfterDrag.current = true
        },
        consumeClick: () => {
          const consumed = clickAfterDrag.current
          clickAfterDrag.current = false
          return consumed
        },
      }
    },
    /** Handlers for a task's track: on an undated one, a drag sets dates. They stay while
     *  the drag gives the row a bar, which then shows over the track. */
    track(
      task: TaskRead,
      shape: GanttShape,
    ): React.HTMLAttributes<HTMLElement> | undefined {
      if (readOnly) return undefined
      return {
        ...pointerHandlers,
        onPointerDown: (event) => {
          // Pressed on a bar: that's the bar's drag.
          if (event.target !== event.currentTarget || shape.kind !== "none")
            return
          begin(event, task, "create")
        },
      }
    },
  }
}

export type GanttEditing = ReturnType<typeof useGanttEditing>
