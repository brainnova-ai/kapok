import { useId, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import type { TaskRead } from "@/api/generated/model"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
} from "@/components/ui/popover"

import { ROW_HEIGHT } from "./GanttBar"
import type { GanttEdge, GanttScale, GanttStub } from "./gantt"
import { StatusIcon } from "./status"
import type { LinkPreview } from "./useGanttLinks"

/** How far an arrow runs straight out of a bar before it turns. */
const GAP = 8
/** A stub's length, left of the bar it leads into. */
const STUB = 14
/** How wide an arrow takes the pointer. */
const HIT_WIDTH = 10

/** How round an arrow's bends are. */
const RADIUS = 4

const rowCenter = (row: number) => row * ROW_HEIGHT + ROW_HEIGHT / 2

type Point = [number, number]

/** A path through right-angled `points` with its bends rounded off (smaller where a
 *  segment is too short for the full radius). */
function roundedPath(points: Point[]): string {
  const [start, ...rest] = points
  if (!start) return ""
  let path = `M${start[0]},${start[1]}`
  rest.forEach(([x, y], index) => {
    const before = points[index] ?? start
    const after = rest[index + 1]
    if (!after) {
      path += ` L${x},${y}`
      return
    }
    const radius = Math.min(
      RADIUS,
      Math.hypot(x - before[0], y - before[1]) / 2,
      Math.hypot(after[0] - x, after[1] - y) / 2,
    )
    const inX = x - Math.sign(x - before[0]) * radius
    const inY = y - Math.sign(y - before[1]) * radius
    const outX = x + Math.sign(after[0] - x) * radius
    const outY = y + Math.sign(after[1] - y) * radius
    path += ` L${inX},${inY} Q${x},${y} ${outX},${outY}`
  })
  return path
}

/** A right-angled path from the blocker's right edge to the task's left edge, with rounded
 *  bends. When the task starts far enough to the right, one bend down (or up) beside the
 *  blocker; otherwise the arrow goes back along the line between the rows and comes in
 *  from the left. */
function edgePath(
  edge: Pick<GanttEdge, "fromRow" | "toRow" | "fromDay" | "toDay">,
  scale: GanttScale,
): string {
  const x1 = scale.x(edge.fromDay) + scale.pxPerDay
  const y1 = rowCenter(edge.fromRow)
  const x2 = scale.x(edge.toDay)
  const y2 = rowCenter(edge.toRow)
  if (x2 - x1 >= 2 * GAP) {
    return roundedPath([
      [x1, y1],
      [x1 + GAP, y1],
      [x1 + GAP, y2],
      [x2, y2],
    ])
  }
  const between =
    (edge.fromRow + (edge.toRow > edge.fromRow ? 1 : 0)) * ROW_HEIGHT
  return roundedPath([
    [x1, y1],
    [x1 + GAP, y1],
    [x1 + GAP, between],
    [x2 - GAP, between],
    [x2 - GAP, y2],
    [x2, y2],
  ])
}

/** The line of a link being drawn: the arrow it would become over a task that takes it,
 *  otherwise straight to the pointer. */
function previewPath(preview: LinkPreview, scale: GanttScale): string {
  if (preview.target) {
    return edgePath(
      {
        fromRow: preview.fromRow,
        fromDay: preview.fromDay,
        toRow: preview.target.row,
        toDay: preview.target.day,
      },
      scale,
    )
  }
  const x1 = scale.x(preview.fromDay) + scale.pxPerDay
  return `M${x1},${rowCenter(preview.fromRow)} L${preview.x},${preview.y}`
}

const edgeId = (edge: Pick<GanttEdge, "blockerId" | "taskId">) =>
  `${edge.blockerId}-${edge.taskId}`

/**
 * The "blocked by" links as arrows over the rows: late ones (the task starts before its
 * blocker is due) in the destructive colour, ones attached to a collapsed parent dashed.
 * A link to a blocker that isn't shown is a stub at the task's start, labelled with the
 * blocker's key. `preview` is the line of a link being drawn.
 *
 * Two layers: the arrows' click targets (focusable, each opens a popover that can remove
 * the link) lie under the bars, so a bar an arrow crosses still takes its drags; the drawn
 * arrows lie over them and don't take the pointer.
 */
export function GanttArrows({
  edges,
  stubs,
  scale,
  rows,
  tasks,
  preview,
  onRemove,
}: {
  edges: GanttEdge[]
  stubs: GanttStub[]
  scale: GanttScale
  rows: number
  /** The tasks by id, for the links' keys and titles. */
  tasks: ReadonlyMap<string, TaskRead>
  preview?: LinkPreview
  /** Removes a link; without it (read-only) the popover only tells. */
  onRemove?: (blocker: TaskRead, task: TaskRead) => void
}) {
  const { t } = useTranslation()
  // Without the colons or guillemets some React versions put in ids, which url(#…) chokes on.
  const id = useId().replace(/[^\w-]/g, "")
  const marker = (kind: "arrow" | "late" | "preview") => `${id}-${kind}`
  const [selected, setSelected] = useState<{
    id: string
    element: SVGPathElement
  }>()
  // Kept after closing, to give the focus back to.
  const lastSelected = useRef<SVGPathElement | null>(null)
  const size = { width: scale.width, height: rows * ROW_HEIGHT }

  const linked = (edge: GanttEdge) => {
    const blocker = tasks.get(edge.blockerId)
    const task = tasks.get(edge.taskId)
    return blocker && task ? { blocker, task } : undefined
  }
  const open = (edge: GanttEdge, element: SVGPathElement) => {
    lastSelected.current = element
    setSelected({ id: edgeId(edge), element })
  }
  // Gone when the link was removed (here or by someone else).
  const selectedEdge =
    selected && edges.find((edge) => edgeId(edge) === selected.id)
  const shown = selectedEdge && linked(selectedEdge)

  return (
    <>
      <svg
        aria-label={t("tasks.gantt.link.links")}
        className="pointer-events-none absolute top-0 z-10 overflow-visible"
        {...size}
      >
        {edges.flatMap((edge) => {
          const link = linked(edge)
          if (!link) return []
          const label = t(
            edge.late ? "tasks.gantt.link.lateLabel" : "tasks.gantt.link.label",
            { blocker: link.blocker.key, task: link.task.key },
          )
          return [
            // biome-ignore lint/a11y/useSemanticElements: an arrow is an SVG path; a button can't follow its bends
            <path
              key={edgeId(edge)}
              data-edge-target={edgeId(edge)}
              d={edgePath(edge, scale)}
              role="button"
              tabIndex={0}
              aria-label={label}
              aria-haspopup="dialog"
              aria-expanded={selected?.id === edgeId(edge)}
              fill="none"
              strokeWidth={HIT_WIDTH}
              strokeLinejoin="round"
              className="hover:stroke-primary/20 focus-visible:stroke-ring/50 cursor-pointer stroke-transparent outline-none [pointer-events:stroke]"
              onClick={(event) => open(edge, event.currentTarget)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return
                event.preventDefault()
                open(edge, event.currentTarget)
              }}
            />,
          ]
        })}
      </svg>
      <svg
        aria-hidden
        className="pointer-events-none absolute top-0 z-[12] overflow-visible"
        {...size}
      >
        <defs>
          {(["arrow", "late", "preview"] as const).map((kind) => (
            // A marker takes its colour from where it's defined, not from the path.
            <marker
              key={kind}
              id={marker(kind)}
              className={
                kind === "late"
                  ? "text-destructive"
                  : kind === "preview"
                    ? "text-primary"
                    : "text-muted-foreground/70"
              }
              // The same small head whatever the line's width.
              markerUnits="userSpaceOnUse"
              viewBox="0 0 6 6"
              refX="6"
              refY="3"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0,0 L6,3 L0,6 z" fill="currentColor" />
            </marker>
          ))}
        </defs>
        {edges.map((edge) => (
          <path
            key={edgeId(edge)}
            data-edge={edgeId(edge)}
            d={edgePath(edge, scale)}
            fill="none"
            strokeWidth={selected?.id === edgeId(edge) ? 2 : 1}
            strokeDasharray={edge.dashed ? "4 3" : undefined}
            markerEnd={`url(#${marker(edge.late ? "late" : "arrow")})`}
            className={
              edge.late ? "stroke-destructive" : "stroke-muted-foreground/70"
            }
          />
        ))}
        {stubs.map((stub) => {
          const x = scale.x(stub.day)
          const y = rowCenter(stub.row)
          return (
            <g
              key={`${stub.blocker.id}-${stub.taskId}`}
              data-stub={stub.blocker.key}
              className={
                stub.late ? "text-destructive" : "text-muted-foreground/70"
              }
            >
              <title>
                {t("tasks.dependencies.blockedByKeys", {
                  keys: stub.blocker.key,
                })}
              </title>
              <path
                d={`M${x - STUB},${y} H${x}`}
                fill="none"
                stroke="currentColor"
                strokeWidth={1}
                markerEnd={`url(#${marker(stub.late ? "late" : "arrow")})`}
              />
              <text
                x={x - STUB - 3}
                y={y}
                textAnchor="end"
                dominantBaseline="central"
                fill="currentColor"
                className="font-mono text-[0.625rem]"
              >
                {stub.blocker.key}
              </text>
            </g>
          )
        })}
        {preview && (
          <path
            data-link-preview
            d={previewPath(preview, scale)}
            fill="none"
            strokeWidth={1.5}
            strokeDasharray={preview.target ? undefined : "4 3"}
            markerEnd={`url(#${marker("preview")})`}
            className="stroke-primary"
          />
        )}
      </svg>
      <Popover
        open={shown !== undefined}
        onOpenChange={(isOpen) => {
          if (!isOpen) setSelected(undefined)
        }}
      >
        <PopoverContent
          anchor={selected?.element}
          side="top"
          className="w-80"
          finalFocus={() => {
            lastSelected.current?.focus({ preventScroll: true })
            return false
          }}
        >
          {shown && selectedEdge && (
            <>
              <PopoverHeader>
                <PopoverTitle>{t("tasks.gantt.link.title")}</PopoverTitle>
              </PopoverHeader>
              <div className="flex flex-col gap-0.5">
                <LinkedTask task={shown.blocker} />
                <span className="text-muted-foreground pl-5 text-xs">
                  {t("tasks.gantt.link.blocks")}
                </span>
                <LinkedTask task={shown.task} />
              </div>
              {selectedEdge.late && (
                <p className="text-destructive text-xs">
                  {t("tasks.gantt.link.late", {
                    blocker: shown.blocker.key,
                    task: shown.task.key,
                  })}
                </p>
              )}
              {onRemove && (
                <Button
                  variant="destructive"
                  size="sm"
                  className="self-start"
                  onClick={() => {
                    setSelected(undefined)
                    onRemove(shown.blocker, shown.task)
                  }}
                >
                  {t("tasks.gantt.link.remove")}
                </Button>
              )}
            </>
          )}
        </PopoverContent>
      </Popover>
    </>
  )
}

function LinkedTask({ task }: { task: TaskRead }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <StatusIcon status={task.status} className="size-3.5 shrink-0" />
      <span className="text-muted-foreground shrink-0 font-mono text-xs">
        {task.key}
      </span>
      <span className="truncate">{task.title}</span>
    </span>
  )
}
