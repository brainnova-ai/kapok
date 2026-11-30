import { keepPreviousData } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SquareChartGanttIcon,
} from "lucide-react"
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"

import { useListAbsences } from "@/api/generated/capacity/capacity"
import {
  type ListTasksParams,
  type ProjectRead,
  type TaskRead,
  TaskStatus,
} from "@/api/generated/model"
import { useListTasks } from "@/api/generated/tasks/tasks"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { today as currentDay } from "@/lib/dates"
import { formatDate, formatDayMonth, formatDayMonthRange } from "@/lib/format"

import { AssigneeAvatars } from "./Assignees"
import { GanttArrows } from "./GanttArrows"
import { GanttBar, type LinkRole, ROW_HEIGHT } from "./GanttBar"
import { GanttBackground, GanttHeader, useGanttHolidays } from "./GanttHeader"
import { GanttLegend } from "./GanttShapes"
import {
  absenceWarnings,
  buildGantt,
  daysBetween,
  type Gantt,
  type GanttRow,
  type GanttScale,
  type LateNotes,
  lateNotes,
  offscreen,
  type RowNotes,
  rowNotes,
  type Viewport,
  withAbsences,
  withDates,
  withLinks,
  type Zoom,
} from "./gantt"
import { RepeatIndicator } from "./RepeatIndicator"
import { isOpen, StatusIcon, statusLabel } from "./status"
import {
  type GanttEditing,
  useGanttEditing,
  usePendingDates,
} from "./useGanttEdits"
import { type Linking, useGanttLinking, usePendingLinks } from "./useGanttLinks"

// The chart's layout: a bordered card that is one scroll container for both axes. The
// label column (--gantt-labels wide: 300 px, 144 px on phones) sticks to the left, the
// header to the top; the timeline starts where it ends. Rows are ROW_HEIGHT high (two lines of text), so the background, the bars and
// the arrows share one grid.

interface TaskGanttProps {
  project: ProjectRead
  /** Assignee, due, waiting and blocked filters; closed tasks are toggled in the chart. */
  params: ListTasksParams
  zoom: Zoom
  onZoomChange: (zoom: Zoom) => void
  /** Where the chart's controls (closed tasks, today, zoom) go, e.g. the page's tab row;
   *  above the chart without one. */
  tools?: HTMLElement | null
}

/** The project's tasks and subtasks as bars on a timeline, with their "blocked by" links
 *  as arrows. Dragging a bar (or pressing arrow keys on it) changes its dates, except in an
 *  archived project. */
export function TaskGantt({
  project,
  params,
  zoom,
  onZoomChange,
  tools,
}: TaskGanttProps) {
  const { t } = useTranslation()
  // The whole project: links and parents need every task, whatever the filters.
  const tasks = useListTasks({ project_id: project.id })
  // The filtered list only says which tasks match.
  const filtering = Object.values(params).some((value) => value !== undefined)
  const matching = useListTasks(
    { ...params, project_id: project.id },
    { query: { enabled: filtering, placeholderData: keepPreviousData } },
  )
  const matches = useMemo(
    () =>
      filtering && matching.data
        ? new Set(matching.data.map((task) => task.id))
        : undefined,
    [filtering, matching.data],
  )
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [showClosed, setShowClosed] = useState(false)

  if (tasks.isPending || (filtering && matching.isPending)) {
    return (
      <div className="flex flex-col gap-3 px-6 pb-6">
        <div className="mx-auto w-full max-w-6xl">
          <Skeleton className="h-7 w-72" />
        </div>
        {[0, 1, 2, 3, 4].map((row) => (
          <Skeleton key={row} className="h-7 w-full" />
        ))}
      </div>
    )
  }

  if (tasks.isError || (filtering && matching.isError)) {
    return (
      <div className="px-6 pb-6">
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("tasks.loadError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              onClick={() => {
                void tasks.refetch()
                if (filtering) void matching.refetch()
              }}
            >
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  if (tasks.data.length === 0) {
    return (
      <div className="px-6 pb-6">
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SquareChartGanttIcon />
            </EmptyMedia>
            <EmptyTitle>{t("tasks.empty.title")}</EmptyTitle>
            <EmptyDescription>{t("tasks.gantt.empty")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  return (
    <GanttChart
      tasks={tasks.data}
      readOnly={project.archived_at !== null}
      matches={matches}
      zoom={zoom}
      onZoomChange={onZoomChange}
      collapsed={collapsed}
      onToggle={(taskId) =>
        setCollapsed((current) => {
          const next = new Set(current)
          if (next.has(taskId)) next.delete(taskId)
          else next.add(taskId)
          return next
        })
      }
      showClosed={showClosed}
      onShowClosedChange={setShowClosed}
      tools={tools}
    />
  )
}

function GanttChart({
  tasks,
  readOnly,
  matches,
  zoom,
  onZoomChange,
  collapsed,
  onToggle,
  showClosed,
  onShowClosedChange,
  tools,
}: {
  tasks: TaskRead[]
  readOnly: boolean
  matches: ReadonlySet<string> | undefined
  zoom: Zoom
  onZoomChange: (zoom: Zoom) => void
  collapsed: ReadonlySet<string>
  onToggle: (taskId: string) => void
  showClosed: boolean
  onShowClosedChange: (show: boolean) => void
  tools: HTMLElement | null | undefined
}) {
  const { t } = useTranslation()
  const today = currentDay()
  // Dragged, typed or saving dates and links go into the model: bars, arrows, brackets
  // and the range all follow them.
  const edits = usePendingDates()
  const links = usePendingLinks()
  const shown = useMemo(
    () => withLinks(withDates(tasks, edits.pending), links.pending.values()),
    [tasks, edits.pending, links.pending],
  )
  const byId = useMemo(
    () => new Map(shown.map((task) => [task.id, task])),
    [shown],
  )
  const plain = useMemo(
    () =>
      buildGantt({ tasks: shown, zoom, collapsed, showClosed, matches, today }),
    [shown, zoom, collapsed, showClosed, matches, today],
  )
  // Everyone's absences in the range, drawn on the bars when they arrive (the chart doesn't
  // wait for them). The previous range's stay while a growing range loads.
  const absences = useListAbsences(
    { date_from: plain.range.start, date_to: plain.range.end },
    { query: { placeholderData: keepPreviousData } },
  )
  const gantt: Gantt = useMemo(
    () => ({ ...plain, rows: withAbsences(plain.rows, absences.data ?? []) }),
    [plain, absences.data],
  )
  const { rows, range, scale, header, edges, stubs } = gantt
  const late = useMemo(() => lateNotes(gantt, shown), [gantt, shown])
  // Also for the absence warnings: holidays aren't working days.
  const holidays = useGanttHolidays(range)
  const scroll = useTimelineScroll(scale, today)
  const editing = useGanttEditing({
    scale,
    readOnly,
    edits,
    container: scroll.container,
    labels: scroll.labels,
  })
  const layer = useRef<HTMLDivElement>(null)
  const linking = useGanttLinking({
    tasks: shown,
    rows,
    readOnly,
    links,
    layer,
    container: scroll.container,
    labels: scroll.labels,
  })
  const hasClosed = tasks.some((task) => task.status === TaskStatus.closed)
  const undated = rows.every((row) => row.shape.kind === "none")
  const axis = { range, scale, zoom, holidays, today, header }
  const controls = (
    <>
      {/* Hides only Closed: Done stays, it's work that was done. */}
      {hasClosed && (
        <Toggle
          variant="outline"
          size="sm"
          pressed={showClosed}
          onPressedChange={(pressed) => onShowClosedChange(pressed)}
        >
          {t("tasks.gantt.showClosed")}
        </Toggle>
      )}
      <Button variant="ghost" size="sm" onClick={scroll.toToday}>
        {t("tasks.gantt.today")}
      </Button>
      <ToggleGroup
        variant="segmented"
        size="sm"
        spacing={0.5}
        aria-label={t("tasks.gantt.zoom")}
        value={[zoom]}
        onValueChange={(value) => {
          const next = value[0]
          if (next === "week" || next === "month") onZoomChange(next)
        }}
      >
        <ToggleGroupItem value="week">
          {t("tasks.gantt.weekZoom")}
        </ToggleGroupItem>
        <ToggleGroupItem value="month">
          {t("tasks.gantt.month")}
        </ToggleGroupItem>
      </ToggleGroup>
    </>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 pb-4">
      {tools ? (
        createPortal(controls, tools)
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {controls}
        </div>
      )}

      <div
        ref={scroll.container}
        onScroll={scroll.onScroll}
        className="bg-card min-h-0 overflow-auto rounded-xl border [--gantt-labels:--spacing(36)] sm:[--gantt-labels:--spacing(75)]"
      >
        <div className="relative w-max min-w-full">
          <div className="bg-card sticky top-0 z-30 flex border-b">
            <div
              ref={scroll.labels}
              className="bg-card text-muted-foreground sticky left-0 z-10 flex w-(--gantt-labels) shrink-0 items-end border-r px-4 pb-2.5 text-xs font-medium"
            >
              {t("tasks.gantt.taskColumn")}
            </div>
            <GanttHeader {...axis} />
          </div>

          {rows.length > 0 && undated && !readOnly && (
            <div className="flex h-10 border-b">
              <div className="bg-card sticky left-0 z-20 w-(--gantt-labels) shrink-0 border-r" />
              <p className="text-muted-foreground sticky left-(--gantt-labels) flex items-center px-3 text-sm">
                {t("tasks.gantt.dragHint")}
              </p>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="sticky left-0 w-[min(100%,100vw)] p-6">
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>
                    {matches
                      ? t("tasks.noMatches.title")
                      : t("tasks.gantt.allClosed")}
                  </EmptyTitle>
                  {matches && (
                    <EmptyDescription>
                      {t("tasks.noMatches.description")}
                    </EmptyDescription>
                  )}
                </EmptyHeader>
              </Empty>
            </div>
          ) : (
            <div className="relative">
              <div className="absolute inset-y-0 left-(--gantt-labels)">
                <GanttBackground {...axis} />
              </div>
              {rows.map((row, index) => (
                <GanttRowView
                  key={row.task.id}
                  row={row}
                  index={index}
                  last={index === rows.length - 1}
                  scale={scale}
                  today={today}
                  onToggle={onToggle}
                  editing={editing}
                  pending={edits.pending.has(row.task.id)}
                  link={
                    linking.linking && linking.linking.source.id !== row.task.id
                      ? undefined
                      : linking.dot(row.task)
                  }
                  linkRole={linkRole(linking.linking, row.task.id)}
                  late={late.get(row.task.id)}
                  holidays={holidays}
                />
              ))}
              {/* No z-index: its layers go under and over the bars. */}
              <div ref={layer} className="absolute top-0 left-(--gantt-labels)">
                <GanttArrows
                  edges={edges}
                  stubs={stubs}
                  scale={scale}
                  rows={rows.length}
                  tasks={byId}
                  preview={linking.linking?.preview}
                  onRemove={linking.remove}
                />
              </div>
              <OffscreenMarkers
                rows={rows}
                scale={scale}
                today={today}
                container={scroll.container}
                labels={scroll.labels}
                onScrollTo={scroll.toDay}
              />
            </div>
          )}
        </div>
      </div>
      {rows.length > 0 && <GanttLegend />}
      <p aria-live="polite" className="sr-only">
        {editing.announcement}
      </p>
      <p aria-live="polite" className="sr-only">
        {linking.announcement}
      </p>
      {!readOnly && (
        <p id={editing.describedBy} className="sr-only">
          {t("tasks.gantt.keyboardHint")}
        </p>
      )}
    </div>
  )
}

/** Where a task's bar stands while a link is drawn. */
function linkRole(
  linking: Linking | undefined,
  taskId: string,
): LinkRole | undefined {
  if (!linking) return undefined
  if (linking.source.id === taskId) return "source"
  if (linking.over === taskId) return "over"
  return linking.targets.has(taskId) ? "target" : "dimmed"
}

/**
 * Keeps the timeline where the user looks: it opens with today at the left third of the
 * visible track, and a zoom change keeps the day that was there. A range that grows or
 * shrinks with the dates (while dragging, say) keeps every day exactly where it was.
 * `toDay` scrolls a day to the left third, `toToday` back to today.
 */
function useTimelineScroll(scale: GanttScale, today: string) {
  const container = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  // The day at the left third of the visible track.
  const anchor = useRef(today)
  const current = useRef(scale)
  // The scale the scroll position was last set for.
  const placed = useRef<GanttScale | null>(null)

  useLayoutEffect(() => {
    current.current = scale
    const element = container.current
    if (!element) return
    const previous = placed.current
    placed.current = scale
    if (previous?.pxPerDay === scale.pxPerDay) {
      const shift = daysBetween(scale.day(0), previous.day(0)) * scale.pxPerDay
      if (shift !== 0) element.scrollLeft += shift
      return
    }
    element.scrollLeft = scrollFor(
      element,
      labels.current,
      scale,
      anchor.current,
    )
  }, [scale])

  const toDay = (day: string) => {
    const element = container.current
    anchor.current = day
    element?.scrollTo?.({
      left: scrollFor(element, labels.current, scale, day),
      behavior: "smooth",
    })
  }

  return {
    container,
    labels,
    onScroll: () => {
      const element = container.current
      if (element) {
        anchor.current = current.current.day(
          element.scrollLeft + trackThird(element, labels.current),
        )
      }
    },
    toDay,
    toToday: () => toDay(today),
  }
}

/** The part of the timeline in view, measured again (once a frame) while the chart scrolls
 *  or resizes, and for a new scale. Zero wide until it has been laid out. */
function useViewport(
  container: RefObject<HTMLDivElement | null>,
  labels: RefObject<HTMLDivElement | null>,
  scale: GanttScale,
): Viewport {
  const [viewport, setViewport] = useState<Viewport>({ left: 0, right: 0 })
  // An effect, not a layout effect: it measures after the chart has set the scroll
  // position for the new scale.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new scale moves the timeline
  useEffect(() => {
    const element = container.current
    if (!element) return
    let frame = 0
    const measure = () => {
      frame = 0
      const left = element.scrollLeft
      const right =
        left + element.clientWidth - (labels.current?.offsetWidth ?? 0)
      setViewport((current) =>
        current.left === left && current.right === right
          ? current
          : { left, right },
      )
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure)
    }
    measure()
    element.addEventListener("scroll", schedule, { passive: true })
    const resize = new ResizeObserver(schedule)
    resize.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      element.removeEventListener("scroll", schedule)
      resize.disconnect()
    }
  }, [container, labels, scale])
  return viewport
}

/**
 * For each row whose shape is out of view, a small button at that edge of the visible track
 * with the date nearest to it ("‹ 28.09.", "15.12. ›"); a click scrolls the chart to the
 * shape. It goes once any of the shape is in view. Its own component, so scrolling only
 * re-renders the buttons. Pointer only: a bar scrolls into view when it gets the focus.
 */
function OffscreenMarkers({
  rows,
  scale,
  today,
  container,
  labels,
  onScrollTo,
}: {
  rows: GanttRow[]
  scale: GanttScale
  today: string
  container: RefObject<HTMLDivElement | null>
  labels: RefObject<HTMLDivElement | null>
  onScrollTo: (day: string) => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const viewport = useViewport(container, labels, scale)
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute top-0 left-(--gantt-labels)"
      style={{ width: scale.width }}
    >
      {rows.map((row, index) => {
        const away = offscreen(row, scale, today, viewport)
        if (!away) return null
        const before = away.side === "before"
        const [first, last] = away.span
        const day = before ? last : first
        // Beyond the timeline (see ganttRange): scrolling can't reach it, the task opens.
        const beyond =
          scale.x(last) + scale.pxPerDay <= 0 || scale.x(first) >= scale.width
        return (
          <div
            key={row.task.id}
            className={cn(
              "absolute inset-x-0 flex items-center",
              !before && "justify-end",
            )}
            style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
          >
            {/* Sticks to the visible track's edge, past the label column on the left. */}
            <Hint
              label={
                beyond
                  ? t("tasks.gantt.beyondTimeline", { date: formatDate(day) })
                  : t("tasks.gantt.scrollTo", { date: formatDate(day) })
              }
            >
              <Button
                variant="outline"
                size="xs"
                tabIndex={-1}
                data-offscreen={away.side}
                className={cn(
                  "pointer-events-auto sticky z-[14] font-mono",
                  before
                    ? "left-[calc(var(--gantt-labels)+--spacing(2))]"
                    : "right-2",
                )}
                onClick={() =>
                  beyond
                    ? void navigate({
                        to: "/tasks/$taskKey",
                        params: { taskKey: row.task.key },
                      })
                    : onScrollTo(first)
                }
              >
                {before && <ChevronLeftIcon data-icon="inline-start" />}
                {beyond ? formatDate(day) : formatDayMonth(day)}
                {!before && <ChevronRightIcon data-icon="inline-end" />}
              </Button>
            </Hint>
          </div>
        )
      })}
    </div>
  )
}

/** A third of the visible track: the scroll area without the label column. */
function trackThird(element: HTMLElement, labels: HTMLElement | null): number {
  return (element.clientWidth - (labels?.offsetWidth ?? 0)) / 3
}

/** The scroll position that puts `day` at the left third of the visible track. Aims at the
 *  middle of the day, so reading the position back gives the same day. */
function scrollFor(
  element: HTMLElement,
  labels: HTMLElement | null,
  scale: GanttScale,
  day: string,
): number {
  return scale.x(day) + scale.pxPerDay / 2 - trackThird(element, labels)
}

/** A task's row: the sticky label (chevron, status, title over its dates and notes,
 *  assignees) and its track with the shape. `index` places it on the arrows' grid. */
function GanttRowView({
  row,
  index,
  last,
  scale,
  today,
  onToggle,
  editing,
  pending,
  link,
  linkRole,
  late,
  holidays,
}: {
  row: GanttRow
  index: number
  /** The card's border closes the last row. */
  last: boolean
  scale: GanttScale
  today: string
  onToggle: (taskId: string) => void
  editing: GanttEditing
  /** Its dates are being dragged, typed or saved. */
  pending: boolean
  /** Its connector dot's handlers. */
  link: React.HTMLAttributes<HTMLElement> | undefined
  linkRole: LinkRole | undefined
  late: LateNotes | undefined
  holidays: ReadonlyMap<string, string>
}) {
  const { t } = useTranslation()
  const { task } = row
  const expanded = !row.collapsed
  const trackHandlers = editing.track(task, row.shape)
  return (
    <div
      className={cn(
        "group/row hover:bg-muted/50 relative flex",
        !last && "border-border/70 border-b",
      )}
      style={{ height: ROW_HEIGHT }}
      data-row={index}
    >
      <div
        className={cn(
          "bg-card group-hover/row:bg-muted sticky left-0 z-20 flex w-(--gantt-labels) shrink-0 items-center gap-2 border-r pr-3 text-sm",
          row.depth === 1 ? "pl-6 sm:pl-15" : "pl-2",
          row.context && "text-muted-foreground",
        )}
      >
        {row.depth === 0 &&
          (row.expandable ? (
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-5"
              aria-expanded={expanded}
              aria-label={t(
                expanded ? "tasks.collapseSubtasks" : "tasks.expandSubtasks",
                { title: task.title },
              )}
              onClick={() => onToggle(task.id)}
            >
              {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
            </Button>
          ) : (
            <span className="w-5 shrink-0" />
          ))}
        <StatusIcon status={task.status} />
        <span className="sr-only">{statusLabel(t, task.status)}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <Hint label={task.title} whenCut>
              <Link
                to="/tasks/$taskKey"
                params={{ taskKey: task.key }}
                className={cn(
                  "min-w-0 truncate hover:underline",
                  task.subtask_count > 0 && !row.context && "font-medium",
                  !isOpen(task.status) && "text-muted-foreground",
                )}
              >
                {task.title}
              </Link>
            </Hint>
            <RepeatIndicator task={task} />
          </span>
          {/* On phones the column has room for the title only: the bar's tooltip has
              the rest. */}
          <div className="hidden min-w-0 sm:flex">
            <NotesLine notes={rowNotes(row, today)} today={today} />
          </div>
        </div>
        {task.assignees.length > 0 && (
          <span className="hidden shrink-0 pl-1 sm:block">
            <AssigneeAvatars users={task.assignees} />
          </span>
        )}
      </div>
      {/* An undated track takes a drag (or a click) to set dates. */}
      {/* Clips bars that reach beyond the timeline (see ganttRange). */}
      <div
        data-track
        className={cn(
          "relative shrink-0 overflow-x-clip",
          row.shape.kind === "none" &&
            trackHandlers &&
            "cursor-crosshair touch-pan-y",
          linkRole === "over" && "bg-primary/10",
        )}
        style={{ width: scale.width }}
        {...trackHandlers}
      >
        <GanttBar
          task={task}
          shape={row.shape}
          scale={scale}
          today={today}
          context={row.context}
          edit={row.shape.kind === "summary" ? undefined : editing.bar(task)}
          editing={pending}
          link={link}
          linkRole={linkRole}
          late={late}
          absences={row.absences}
          warnings={absenceWarnings(task, row.absences, holidays)}
        />
      </div>
    </div>
  )
}

/** A row's second line: its dates, short and in mono (with the year when it isn't this
 *  one), and what to know about it (overdue and blocked in the destructive colour), e.g.
 *  "14.10.–18.10. · 2 Tage drüber". */
function NotesLine({ notes, today }: { notes: RowNotes; today: string }) {
  const { t } = useTranslation()
  const overdue = notes.overdueDays > 0
  const parts: {
    key: string
    text: string
    alert?: boolean
    title?: string
  }[] = []
  if (notes.milestone) {
    parts.push({ key: "milestone", text: t("tasks.gantt.milestone") })
  }
  parts.push({
    key: "dates",
    text: notes.dates
      ? formatDayMonthRange(...notes.dates, today.slice(0, 4))
      : t("tasks.gantt.noDates"),
    alert: overdue,
  })
  if (overdue) {
    parts.push({
      key: "overdue",
      text: t("tasks.gantt.overdueDays", { count: notes.overdueDays }),
      alert: true,
    })
  }
  if (notes.blocked) {
    parts.push({ key: "blocked", text: t("tasks.gantt.blocked"), alert: true })
  }
  if (notes.paused) {
    parts.push({ key: "paused", text: t("tasks.status.paused") })
  }
  if (notes.subtasks) {
    const { done, total } = notes.subtasks
    parts.push({
      key: "subtasks",
      text: `${done}/${total}`,
      title: t("tasks.subtasksDone", { done, total }),
    })
  }
  return (
    <span
      data-notes
      className="text-muted-foreground truncate font-mono text-xs"
    >
      {parts.map((part, index) => (
        <span key={part.key}>
          {index > 0 && <span aria-hidden> · </span>}
          <Hint label={part.title}>
            <span className={cn(part.alert && "text-destructive")}>
              {part.text}
            </span>
          </Hint>
        </span>
      ))}
    </span>
  )
}
