import { useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import type { TFunction } from "i18next"
import { CalendarXIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import type {
  AbsenceRead,
  TaskRead,
  TaskStatus,
  UserRef,
} from "@/api/generated/model"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAbsenceKindLabels } from "@/features/team/labels"
import {
  formatClockRange,
  formatDate,
  formatDateRange,
  formatDayMonth,
  formatDuration,
} from "@/lib/format"

import { openBlockers } from "./blockers"
import { Diamond, OverduePill, SummaryLine, TaskPill } from "./GanttShapes"
import {
  type AbsenceWarning,
  type AssigneeAbsences,
  absenceRuns,
  barProgress,
  type GanttScale,
  type GanttShape,
  type LateNotes,
  overdueSpan,
  subtaskShare,
} from "./gantt"
import { statusLabel } from "./status"

/** A row's height in pixels: two lines of text (title, then dates and notes). The arrows
 *  and the drop targets of a link use the same grid. */
export const ROW_HEIGHT = 56

/** A bar narrower than this has no end handles (they'd leave no middle): move it, or
 *  change its dates with the keys or at a larger zoom. */
const MIN_RESIZABLE_WIDTH = 24

/** What makes a bar editable (from `useGanttEditing`). */
export interface BarEdit {
  handlers: Pick<
    React.DOMAttributes<HTMLElement>,
    | "onPointerDown"
    | "onPointerMove"
    | "onPointerUp"
    | "onPointerCancel"
    | "onLostPointerCapture"
    | "onKeyDown"
    | "onBlur"
  >
  /** The keyboard instructions' id. */
  describedBy: string
  /** True for the click that ends a drag, which doesn't open the task. */
  consumeClick: () => boolean
  /** Removes the task's dates (from the bar's menu). */
  clear: () => void
  /** The bar's menu opened, by a right-click or a long press (`event`). */
  menuOpened: (event: Event) => void
}

// Written out so Tailwind sees every class.
const lineColor: Record<TaskStatus, string> = {
  not_started: "border-status-not-started",
  in_progress: "border-status-in-progress",
  paused: "border-status-paused",
  done: "border-status-done",
  closed: "border-status-closed",
}

/** Where a bar stands while a link is drawn: where it starts, the task under the pointer
 *  that takes it, one that would take it, or one that can't. */
export type LinkRole = "source" | "over" | "target" | "dimmed"

/** An end handle: a few pixels at the pill's edge, wider for touch. */
const gripClass =
  "hover:bg-foreground/15 absolute top-1/2 h-5 w-1.5 -translate-y-1/2 cursor-ew-resize pointer-coarse:w-3"

/** Vertically centred on the row, like every shape. */
const centred = "absolute top-1/2 -translate-y-1/2"

/** The dates a shape shows, for its label and tooltip. */
export function shapeDates(t: TFunction, shape: GanttShape): string {
  switch (shape.kind) {
    case "bar":
      return formatDateRange(shape.start, shape.end)
    case "summary":
      return t("tasks.gantt.fromSubtasks", {
        dates: formatDateRange(shape.start, shape.end),
      })
    case "milestone":
      return t("tasks.gantt.dueOn", { date: formatDate(shape.day) })
    case "startMarker":
      return t("tasks.gantt.startsOn", { date: formatDate(shape.day) })
    case "none":
      return t("tasks.gantt.noDates")
  }
}

/**
 * A task's shape on its track, as a pill centred on the row: a bar from start to due (an
 * in-progress one filled by its progress; a parent's thin, filled by its finished
 * subtasks), a diamond with its date for a due date alone, an opening half pill for a start
 * date alone, a thin bar over the subtasks for a parent without dates of its own. An open
 * task past its due date gets a red piece from the day after it up to today. Focusable,
 * with the details in a tooltip; a click opens the task.
 *
 * With `edit`, the bar takes drags (the middle moves it, the end handles change start or
 * due) and keys, and a right-click (or a long press) opens a menu that removes its dates. `editing` shows its dates beside it while they're dragged or saving.
 * With `link`, hovering the row or focusing the bar shows a connector dot at its end, which
 * takes a drag onto another task to make this one its blocker.
 *
 * The days an assignee is away are hatched on a bar (lighter where it's only part of the
 * day). The tooltip lists the absences and warns when they put the task at risk
 * (`absenceWarnings`); the label says who's away.
 */
export function GanttBar({
  task,
  shape,
  scale,
  today,
  context = false,
  edit,
  editing = false,
  link,
  linkRole,
  late,
  absences = [],
  warnings = [],
}: {
  task: TaskRead
  shape: GanttShape
  scale: GanttScale
  today: string
  /** Only there for its subtasks: greyed. */
  context?: boolean
  edit?: BarEdit
  editing?: boolean
  /** The connector dot's handlers (from `useGanttLinking`). */
  link?: React.HTMLAttributes<HTMLElement>
  linkRole?: LinkRole
  /** The late links it's part of, for the tooltip. */
  late?: LateNotes
  /** Its assignees' absences within its dates. */
  absences?: AssigneeAbsences[]
  /** The assignees whose absences put it at risk. */
  warnings?: AbsenceWarning[]
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  if (shape.kind === "none") return null

  const overdue = overdueSpan(task, today)
  const dates = shapeDates(t, shape)
  const label = [
    t("tasks.gantt.barLabel", { key: task.key, title: task.title, dates }),
    ...absences.map(({ user }) => {
      const warning = warnings.find((entry) => entry.user.id === user.id)
      return warning
        ? warningText(t, warning)
        : t("tasks.gantt.absence.some", { name: user.name })
    }),
  ].join(". ")
  const [first, last] =
    shape.kind === "milestone" || shape.kind === "startMarker"
      ? [shape.day, shape.day]
      : [shape.start, shape.end]
  const left = scale.x(first)
  const width = scale.x(last) + scale.pxPerDay - left
  // The pill shows the focus ring and the link highlight: the button is the whole row high.
  const ring = cn(
    "group-focus-visible/bar:ring-3 group-focus-visible/bar:ring-ring/50",
    (linkRole === "over" || linkRole === "source") && "ring-primary ring-2",
  )
  const share = subtaskShare(task)

  let body: React.ReactNode
  let box: { left: number; width: number }
  // The pill's height, for the absence hatching clipped to it.
  let height = "h-5"
  switch (shape.kind) {
    case "bar":
      box = { left, width }
      if (share !== undefined) {
        height = "h-2"
        body = (
          <SummaryLine
            share={share}
            className={cn(centred, "inset-x-0 h-2", ring)}
          />
        )
      } else {
        body = (
          <TaskPill
            status={task.status}
            progress={barProgress(task)}
            className={cn(centred, "inset-x-0 h-5", ring)}
          />
        )
      }
      break
    case "summary":
      box = { left, width }
      height = "h-2"
      body = (
        <SummaryLine
          share={share ?? 0}
          className={cn(centred, "inset-x-0 h-2", ring)}
        />
      )
      break
    case "milestone":
      // Centred on its day: the diamond is wider than a day at the smallest zoom.
      box = { left: left + scale.pxPerDay / 2 - 8, width: 16 }
      body = (
        <Diamond
          status={task.status}
          overdue={overdue !== undefined}
          className={ring}
        />
      )
      break
    case "startMarker":
      // Opens at its day and runs on: there's no due date yet.
      box = { left, width: Math.max(width, 10) }
      body = (
        <span
          className={cn(
            centred,
            "inset-x-0 h-5 rounded-l-full border-[1.5px] border-r-0",
            lineColor[task.status],
            ring,
          )}
        />
      )
      break
  }
  // Milestones and start markers are a single day: the icon and tooltip tell.
  const runs = shape.kind === "bar" ? absenceRuns(absences) : []
  const resizable =
    edit !== undefined &&
    shape.kind === "bar" &&
    box.width >= MIN_RESIZABLE_WIDTH
  const shapeEnd = box.left + box.width
  // The overdue piece leaves a hairline gap after the due date.
  const piece = overdue && {
    left: scale.x(overdue.start) + 2,
    width: scale.x(overdue.end) + scale.pxPerDay - scale.x(overdue.start) - 2,
  }
  // Where things beside the shape go: after the overdue piece, if there is one.
  const end = piece ? Math.max(shapeEnd, piece.left + piece.width) : shapeEnd

  const button = (
    <button
      type="button"
      aria-label={label}
      aria-describedby={edit?.describedBy}
      data-shape={shape.kind}
      // Over the arrows' click targets, under the arrows themselves.
      className={cn(
        "peer/bar group/bar absolute inset-y-0 z-[11] scroll-mt-16 scroll-mr-6 scroll-ml-79 outline-none",
        shape.kind === "milestone" && "flex items-center justify-center",
        context && "opacity-50",
        edit && "cursor-grab active:cursor-grabbing",
        linkRole === "dimmed" && "opacity-30",
      )}
      data-link={linkRole}
      style={box}
      {...edit?.handlers}
      onClick={() => {
        if (edit?.consumeClick()) return
        void navigate({
          to: "/tasks/$taskKey",
          params: { taskKey: task.key },
        })
      }}
    />
  )
  const tooltip = (
    <Tooltip>
      <TooltipTrigger
        render={edit ? <ContextMenuTrigger render={button} /> : button}
      >
        {body}
        {runs.length > 0 && (
          // Clipped to the pill's shape; the pointer goes through to the bar.
          <span
            aria-hidden
            className={cn(
              centred,
              "pointer-events-none inset-x-0 overflow-hidden rounded-full",
              height,
            )}
          >
            {runs.map((run) => (
              <span
                key={run.start}
                data-absence={run.partial ? "partial" : "whole"}
                className={cn(
                  "hatched bg-absence/60 absolute inset-y-0",
                  run.partial && "opacity-40",
                )}
                style={{
                  left: scale.x(run.start) - box.left,
                  width: scale.x(run.end) + scale.pxPerDay - scale.x(run.start),
                }}
              />
            ))}
          </span>
        )}
        {resizable && (
          <>
            <span
              data-grip="start"
              className={cn(gripClass, "left-0 rounded-l-full")}
            />
            <span
              data-grip="due"
              className={cn(gripClass, "right-0 rounded-r-full")}
            />
          </>
        )}
      </TooltipTrigger>
      <TooltipContent className="flex max-w-72 flex-col items-start gap-0.5">
        <BarDetails
          task={task}
          dates={dates}
          overdue={overdue !== undefined}
          late={late}
          absences={absences}
          warnings={warnings}
        />
      </TooltipContent>
    </Tooltip>
  )

  return (
    <>
      {piece && (
        <OverduePill
          className={cn(centred, "pointer-events-none z-[11] h-5")}
          style={piece}
        />
      )}
      {edit ? (
        <ContextMenu
          onOpenChange={(open, details) => {
            if (open) edit.menuOpened(details.event)
          }}
        >
          {tooltip}
          <ContextMenuContent>
            <ContextMenuItem onClick={edit.clear}>
              <CalendarXIcon />
              {t("tasks.gantt.clearDates")}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        tooltip
      )}
      {editing ? (
        <span
          aria-hidden
          className={cn(
            centred,
            "bg-popover text-popover-foreground pointer-events-none z-20 rounded-md border px-1.5 py-0.5 text-xs whitespace-nowrap tabular-nums shadow-sm",
          )}
          style={{ left: end + 6 }}
        >
          {dates}
        </span>
      ) : (
        shape.kind === "milestone" && (
          <span
            aria-hidden
            className={cn(
              centred,
              "text-foreground pointer-events-none font-mono text-xs whitespace-nowrap",
              context && "opacity-50",
              // The connector dot takes its place.
              link && "group-hover/row:opacity-0",
            )}
            style={{ left: end + 4 }}
          >
            {formatDayMonth(shape.day)}
          </span>
        )
      )}
      {link && (
        // Mouse and pen only: the task page's dependencies are the keyboard's (and a touch
        // screen's) way to link.
        <span
          aria-hidden
          data-connector
          className={cn(
            centred,
            "z-[13] flex size-4 cursor-crosshair items-center justify-center opacity-0 transition-opacity group-hover/row:opacity-100 peer-focus-visible/bar:opacity-100",
            linkRole === "source" && "opacity-100",
          )}
          style={{ left: shapeEnd + 2 }}
          {...link}
        >
          <span className="border-primary bg-background size-2.5 rounded-full border-2" />
        </span>
      )}
    </>
  )
}

/** Why an assignee's absences put the task at risk, e.g. "Anna ist am Fälligkeitsdatum
 *  abwesend". */
function warningText(t: TFunction, { user, onDue, mostDays }: AbsenceWarning) {
  const name = user.name
  if (onDue && mostDays) {
    return t("tasks.gantt.absence.onDueAndMostDays", { name })
  }
  return onDue
    ? t("tasks.gantt.absence.onDue", { name })
    : t("tasks.gantt.absence.mostDays", { name })
}

/** One absence in the tooltip, e.g. "Anna: Urlaub 03.11.2026 – 07.11.2026", with the times
 *  of a single partial day or how many days are partial. */
function useAbsenceEntry(): (user: UserRef, absence: AbsenceRead) => string {
  const { t } = useTranslation()
  const kinds = useAbsenceKindLabels()
  return (user, absence) => {
    const values = {
      name: user.name,
      kind: kinds[absence.kind],
      dates: formatDateRange(absence.start_date, absence.end_date),
    }
    const parts = absence.partial_days
    const [part] = parts
    if (part && absence.start_date === absence.end_date) {
      return t("tasks.gantt.absence.hours", {
        ...values,
        times: formatClockRange(part.start, part.end),
      })
    }
    return parts.length > 0
      ? t("tasks.gantt.absence.someHours", { ...values, count: parts.length })
      : t("tasks.gantt.absence.entry", values)
  }
}

function BarDetails({
  task,
  dates,
  overdue,
  late,
  absences,
  warnings,
}: {
  task: TaskRead
  dates: string
  overdue: boolean
  late: LateNotes | undefined
  absences: AssigneeAbsences[]
  warnings: AbsenceWarning[]
}) {
  const { t } = useTranslation()
  const absenceEntry = useAbsenceEntry()
  const blockers = openBlockers(task)
  const estimate = task.estimate_minutes
  return (
    <>
      <span className="font-medium">
        <span className="font-mono">{task.key}</span> {task.title}
      </span>
      <span>
        {statusLabel(t, task.status)} · {dates}
        {overdue && ` · ${t("tasks.overdue")}`}
      </span>
      <span>
        {task.assignees.length > 0
          ? task.assignees.map((user) => user.name).join(", ")
          : t("tasks.unassigned")}
      </span>
      {estimate !== null ? (
        <span>
          {t("tasks.estimate.usage", {
            logged: formatDuration(task.logged_minutes),
            estimate: formatDuration(estimate),
          })}
        </span>
      ) : (
        task.logged_minutes > 0 && (
          <span>
            {t("tasks.gantt.logged", {
              logged: formatDuration(task.logged_minutes),
            })}
          </span>
        )
      )}
      {blockers.length > 0 && (
        <span>
          {t("tasks.dependencies.blockedByKeys", {
            keys: blockers.map((blocker) => blocker.key).join(", "),
          })}
        </span>
      )}
      {late && late.startsBefore.length > 0 && (
        <span>
          {t("tasks.gantt.link.startsBefore", {
            count: late.startsBefore.length,
            keys: late.startsBefore.join(", "),
          })}
        </span>
      )}
      {late && late.startedBefore.length > 0 && (
        <span>
          {t("tasks.gantt.link.startedBefore", {
            count: late.startedBefore.length,
            keys: late.startedBefore.join(", "),
          })}
        </span>
      )}
      {warnings.map((warning) => (
        <span key={warning.user.id} className="font-medium">
          {warningText(t, warning)}
        </span>
      ))}
      {absences.flatMap(({ user, absences: own }) =>
        [...own]
          .sort((a, b) => a.start_date.localeCompare(b.start_date))
          .map((absence) => (
            <span key={`${user.id}-${absence.id}`}>
              {absenceEntry(user, absence)}
            </span>
          )),
      )}
    </>
  )
}
