import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { useTranslation } from "react-i18next"

import type { TaskRead } from "@/api/generated/model"

import { ROW_HEIGHT } from "./GanttBar"
import {
  dropTargets,
  type GanttRow,
  type LinkChange,
  rowAt,
  spanOf,
} from "./gantt"
import { useTaskMutations } from "./useTaskMutations"

/**
 * Links shown as added or removed while they save, by "blockerId-taskId" (the chart builds
 * its model from the tasks with these). After the save settles the saved links show; after
 * an error (toasted by `updateTask`) that's the old state again.
 */
export function usePendingLinks() {
  const { updateTask } = useTaskMutations()
  const [pending, setPending] = useState<ReadonlyMap<string, LinkChange>>(
    new Map(),
  )
  // Per link, the save in flight: the next one waits for it, so a link removed while it's
  // still being added doesn't arrive first (and come back).
  const saving = useRef(new Map<string, Promise<unknown>>())

  async function save(change: LinkChange) {
    const id = `${change.blocker.id}-${change.taskId}`
    setPending((current) => new Map(current).set(id, change))
    const send = () =>
      updateTask(
        change.taskId,
        change.add
          ? { add_blocker_ids: [change.blocker.id] }
          : { remove_blocker_ids: [change.blocker.id] },
      )
    const queued = saving.current.get(id)
    const saved = queued ? queued.then(send) : send()
    saving.current.set(id, saved)
    await saved
    if (saving.current.get(id) === saved) saving.current.delete(id)
    // As with dates: the refetched tasks reach the chart a tick later.
    setTimeout(
      () =>
        setPending((current) => {
          if (current.get(id) !== change) return current
          const next = new Map(current)
          next.delete(id)
          return next
        }),
      0,
    )
  }

  return {
    pending,
    /** Makes `blocker` a blocker of `task`. */
    add: (blocker: TaskRead, task: TaskRead) =>
      save({
        blocker: {
          id: blocker.id,
          key: blocker.key,
          title: blocker.title,
          status: blocker.status,
        },
        taskId: task.id,
        add: true,
      }),
    /** Removes the link between `blocker` and `task`. */
    remove: (blocker: TaskRead, task: TaskRead) =>
      save({
        blocker: {
          id: blocker.id,
          key: blocker.key,
          title: blocker.title,
          status: blocker.status,
        },
        taskId: task.id,
        add: false,
      }),
  }
}

export type PendingLinks = ReturnType<typeof usePendingLinks>

/** Where a link being drawn leaves from and where the pointer is, in pixels on the
 *  arrows' grid; `target` once it's over a task that takes the drop. */
export interface LinkPreview {
  fromRow: number
  fromDay: string
  x: number
  y: number
  target?: { row: number; day: string }
}

export interface Linking {
  source: TaskRead
  /** The tasks that take the drop; the others are dimmed. */
  targets: ReadonlySet<string>
  /** The task under the pointer that takes the drop. */
  over: string | undefined
  preview: LinkPreview
}

interface Drag {
  source: TaskRead
  targets: ReadonlySet<string>
  pointerId: number
  element: HTMLElement
  over: TaskRead | undefined
  onEscape: (event: KeyboardEvent) => void
  onLost: (event: PointerEvent) => void
}

/**
 * Drawing links: a bar's connector dot takes a drag onto another task's row, and the
 * dragged-from task becomes that task's blocker. Any part of a row takes the drop (a
 * milestone is a small target, and a row is one task); tasks that can't (itself, already
 * linked, a circle, no dates) are dimmed. Escape, or dropping anywhere else, cancels.
 *
 * The dot holds its own pointer capture and stops its pointerdown, so a bar's date drag
 * never starts from it, and the bars' and tracks' handlers ignore its events.
 */
export function useGanttLinking({
  tasks,
  rows,
  readOnly,
  links,
  layer,
  container,
  labels,
}: {
  /** All of the project's tasks, for the circle check. */
  tasks: TaskRead[]
  rows: GanttRow[]
  readOnly: boolean
  links: PendingLinks
  /** The arrows' layer: positions are read from it. */
  layer: RefObject<HTMLElement | null>
  /** The scroll container and the header's label cell: the visible rows lie between the
   *  header's bottom and the container's edges. */
  container: RefObject<HTMLElement | null>
  labels: RefObject<HTMLElement | null>
}) {
  const { t } = useTranslation()
  const [linking, setLinking] = useState<Linking>()
  const [announcement, setAnnouncement] = useState("")
  const drag = useRef<Drag | null>(null)
  // The handlers read the rows as they are when the pointer moves.
  const current = useRef({ tasks, rows })
  useLayoutEffect(() => {
    current.current = { tasks, rows }
  })

  /** The pointer's position on the arrows' grid and the row under it, if visible. */
  function locate(clientX: number, clientY: number) {
    const box = layer.current?.getBoundingClientRect()
    const x = clientX - (box?.left ?? 0)
    const y = clientY - (box?.top ?? 0)
    const view = container.current?.getBoundingClientRect()
    // Under the sticky header, or outside the scroll area, a row isn't visible.
    // (A width of 0: not laid out, in tests.)
    const visible =
      !view ||
      view.width === 0 ||
      (clientX >= view.left &&
        clientX <= view.right &&
        clientY <= view.bottom &&
        clientY >= (labels.current?.getBoundingClientRect().bottom ?? view.top))
    return {
      x,
      y,
      row: visible ? rowAt(current.current.rows, y, ROW_HEIGHT) : undefined,
    }
  }

  function preview(
    source: TaskRead,
    x: number,
    y: number,
    over: GanttRow | undefined,
  ): LinkPreview | undefined {
    const { rows } = current.current
    const fromRow = rows.findIndex((row) => row.task.id === source.id)
    const fromDay = spanOf(rows[fromRow]?.shape)?.[1]
    if (fromRow < 0 || !fromDay) return undefined
    const toDay = over && spanOf(over.shape)?.[0]
    return {
      fromRow,
      fromDay,
      x,
      y,
      target:
        over && toDay ? { row: rows.indexOf(over), day: toDay } : undefined,
    }
  }

  function move(clientX: number, clientY: number) {
    const state = drag.current
    if (!state) return
    const { x, y, row } = locate(clientX, clientY)
    const over = row && state.targets.has(row.task.id) ? row : undefined
    state.over = over?.task
    const shown = preview(state.source, x, y, over)
    if (!shown) return
    setLinking({
      source: state.source,
      targets: state.targets,
      over: over?.task.id,
      preview: shown,
    })
  }

  function stop(): Drag | null {
    const state = drag.current
    if (!state) return null
    drag.current = null
    window.removeEventListener("keydown", state.onEscape)
    document.removeEventListener("lostpointercapture", state.onLost)
    if (state.element.hasPointerCapture(state.pointerId)) {
      state.element.releasePointerCapture(state.pointerId)
    }
    setLinking(undefined)
    return state
  }

  const isDragOf = (event: React.PointerEvent<HTMLElement>) =>
    drag.current?.element === event.currentTarget &&
    drag.current.pointerId === event.pointerId

  // Leaving the chart ends a link being drawn, Escape listener and all.
  const leave = useRef(() => {})
  useLayoutEffect(() => {
    leave.current = () => {
      stop()
    }
  })
  useEffect(() => () => leave.current(), [])

  return {
    linking,
    announcement,
    /** Removes the link between `blocker` and `task`; none when read-only. */
    remove: readOnly
      ? undefined
      : (blocker: TaskRead, task: TaskRead) => {
          setAnnouncement(
            t("tasks.gantt.link.removed", {
              blocker: blocker.key,
              task: task.key,
            }),
          )
          void links.remove(blocker, task)
        },
    /** Handlers for a task's connector dot; none when read-only. */
    dot(task: TaskRead): React.HTMLAttributes<HTMLElement> | undefined {
      if (readOnly) return undefined
      return {
        onPointerDown: (event) => {
          // Not the bar's or the track's drag.
          event.stopPropagation()
          // Mouse and pen only, like dragging bars.
          if (
            event.button !== 0 ||
            event.pointerType === "touch" ||
            drag.current
          )
            return
          event.preventDefault()
          const { tasks, rows } = current.current
          const element = event.currentTarget
          drag.current = {
            source: task,
            targets: dropTargets(rows, tasks, task),
            pointerId: event.pointerId,
            element,
            over: undefined,
            onEscape: (keyEvent) => {
              if (keyEvent.key !== "Escape") return
              keyEvent.preventDefault()
              stop()
            },
            // A dot removed mid-drag (a live update took its row away) loses the capture
            // without telling React: the browser reports it to the document instead.
            onLost: (lostEvent) => {
              if (
                lostEvent.pointerId === event.pointerId &&
                !element.isConnected
              )
                stop()
            },
          }
          element.setPointerCapture(event.pointerId)
          window.addEventListener("keydown", drag.current.onEscape)
          document.addEventListener("lostpointercapture", drag.current.onLost)
          move(event.clientX, event.clientY)
        },
        onPointerMove: (event) => {
          if (isDragOf(event)) move(event.clientX, event.clientY)
        },
        onPointerUp: (event) => {
          if (!isDragOf(event)) return
          move(event.clientX, event.clientY)
          const state = stop()
          if (!state?.over) return
          setAnnouncement(
            t("tasks.gantt.link.added", {
              blocker: state.source.key,
              task: state.over.key,
            }),
          )
          void links.add(state.source, state.over)
        },
        onPointerCancel: (event) => {
          if (isDragOf(event)) stop()
        },
        onLostPointerCapture: (event) => {
          if (isDragOf(event)) stop()
        },
      }
    },
  }
}
