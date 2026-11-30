import { differenceInCalendarDays } from "date-fns"

import {
  type AbsenceRead,
  type TaskLink,
  type TaskRead,
  TaskStatus,
  type UserRef,
} from "@/api/generated/model"
import {
  absencesOn,
  isWeekend,
  partOn,
  shiftMonth,
} from "@/features/team/calendar"
import {
  addDays,
  today as currentDay,
  endOfWeek,
  startOfWeek,
} from "@/lib/dates"
import { parseIsoDate, toIsoDate } from "@/lib/format"

import { openBlockers } from "./blockers"
import { isOpen } from "./status"

// The Gantt chart's model: rows, shapes, time scale and arrows, computed from the project's
// tasks. Days are API days ("2026-10-20"); a span includes both its first and last day.

export type Zoom = "week" | "month"

/** How wide a day is at each zoom: room for a two-digit day number at week zoom, for a
 *  week's "KW 41" at month zoom. */
const PX_PER_DAY: Record<Zoom, number> = { week: 18, month: 6 }

/** What a task's track shows. */
export type GanttShape =
  /** Start and due date. */
  | { kind: "bar"; start: string; end: string }
  /** Only a due date. */
  | { kind: "milestone"; day: string }
  /** Only a start date. */
  | { kind: "startMarker"; day: string }
  /** A parent without dates of its own, over its dated subtasks (not draggable). */
  | { kind: "summary"; start: string; end: string }
  /** No dates: the empty track takes a drag to set them. */
  | { kind: "none" }

export interface AssigneeAbsences {
  user: UserRef
  /** Days within the task's dates on which they're away all day. */
  whole: string[]
  /** Days on which they're away for part of the day only. */
  partial: string[]
  /** The absences behind those days, for the tooltip. */
  absences: AbsenceRead[]
}

export interface GanttRow {
  task: TaskRead
  /** 1 for a subtask. */
  depth: 0 | 1
  shape: GanttShape
  /** Has subtasks that show under it when expanded (the chevron). */
  expandable: boolean
  collapsed: boolean
  /** Only there for its subtasks (it doesn't match the filters, or is closed while closed
   *  tasks are hidden): drawn greyed. */
  context: boolean
  absences: AssigneeAbsences[]
}

export interface GanttRange {
  start: string
  end: string
  days: number
}

export interface GanttScale {
  pxPerDay: number
  width: number
  /** The left edge of a day. */
  x(day: string): number
  /** The day under a position. */
  day(x: number): string
}

export type HeaderUnit = "day" | "week" | "month"

/** A header cell; the chart labels it from `start` (day number, KW, month). */
export interface HeaderCell {
  unit: HeaderUnit
  /** Its first day within the range (a period cut off at the range's edge starts later). */
  start: string
  x: number
  width: number
  /** Cut off at the range's edge: only the few days of a month around the range's whole
   *  months at month zoom, too narrow for a label. */
  cut: boolean
}

/** Two header rows: the periods (`top`) over the units the zoom shows (`bottom`). */
export interface GanttHeader {
  top: HeaderCell[]
  bottom: HeaderCell[]
}

/** A "blocked by" link between two shown tasks. */
export interface GanttEdge {
  blockerId: string
  taskId: string
  fromRow: number
  toRow: number
  /** The blocker's last day: the arrow leaves at its right edge. */
  fromDay: string
  /** The task's first day: the arrow arrives at its left edge. */
  toDay: string
  /** The task starts before the blocker is due. */
  late: boolean
  /** One end is a subtask of a collapsed parent and attaches to the parent's row. */
  dashed: boolean
}

/** A link to a blocker that isn't shown (filtered out, closed and hidden, or without dates):
 *  a stub at the task's start, labelled with the blocker's key. */
export interface GanttStub {
  taskId: string
  row: number
  day: string
  blocker: TaskLink
  late: boolean
}

export interface Gantt {
  rows: GanttRow[]
  range: GanttRange
  scale: GanttScale
  header: GanttHeader
  edges: GanttEdge[]
  stubs: GanttStub[]
}

export interface GanttInput {
  /** The project's tasks, subtasks included (unfiltered: links and parents need them all). */
  tasks: TaskRead[]
  zoom: Zoom
  /** Parents whose subtasks are folded away. */
  collapsed?: ReadonlySet<string>
  showClosed?: boolean
  /** The tasks matching the active filters; undefined without filters. */
  matches?: ReadonlySet<string>
  /** Everyone's absences in the range; only the assignees' count. */
  absences?: AbsenceRead[]
  today?: string
}

/** Everything the chart draws. */
export function buildGantt({
  tasks,
  zoom,
  collapsed = new Set(),
  showClosed = false,
  matches,
  absences = [],
  today = currentDay(),
}: GanttInput): Gantt {
  const groups = shownGroups(tasks, { showClosed, matches })

  const rows: GanttRow[] = []
  // Where each shown task is drawn: its own row, or its collapsed parent's.
  const anchors = new Map<string, { row: number; hidden: boolean }>()
  const shapes = new Map<string, GanttShape>()
  for (const { task, context, subtasks } of groups) {
    const folded = collapsed.has(task.id)
    const row = rows.length
    const shape = taskShape(task, subtasks)
    shapes.set(task.id, shape)
    anchors.set(task.id, { row, hidden: false })
    rows.push({
      task,
      depth: 0,
      shape,
      expandable: subtasks.length > 0,
      collapsed: folded && subtasks.length > 0,
      context,
      absences: barAbsences(task, absences),
    })
    for (const subtask of subtasks) {
      const subShape = taskShape(subtask)
      shapes.set(subtask.id, subShape)
      if (folded) {
        anchors.set(subtask.id, { row, hidden: true })
        continue
      }
      anchors.set(subtask.id, { row: rows.length, hidden: false })
      rows.push({
        task: subtask,
        depth: 1,
        shape: subShape,
        expandable: false,
        collapsed: false,
        context: false,
        absences: barAbsences(subtask, absences),
      })
    }
  }

  // Folded subtasks count too, so collapsing doesn't move the timeline.
  const dates = [...shapes.values()].flatMap((shape) => spanOf(shape) ?? [])
  const range = ganttRange(dates, zoom, today)
  const scale = ganttScale(range, zoom)

  const byId = new Map(tasks.map((task) => [task.id, task]))
  const inRange = (day: string) => day >= range.start && day <= range.end
  const edges: GanttEdge[] = []
  const stubs: GanttStub[] = []
  for (const [taskId, to] of anchors) {
    const task = byId.get(taskId)
    const toDay = spanOf(shapes.get(taskId))?.[0]
    // Nothing to attach to (or only beyond the timeline): the row's blocked indicator
    // still tells.
    if (!task || !toDay || !inRange(toDay)) continue
    for (const blocker of task.blocked_by) {
      const from = anchors.get(blocker.id)
      // A hidden blocker still has its own dates, for the stub's late flag.
      const fromDay = spanOf(
        shapes.get(blocker.id) ?? taskShape(byId.get(blocker.id)),
      )?.[1]
      // Only while the blocker still blocks (both open, see openBlockers).
      const blocking = openBlockers(task).some((open) => open.id === blocker.id)
      const late = blocking && fromDay !== undefined && toDay < fromDay
      // A blocker beyond the timeline gets a stub, like a hidden one.
      if (from && fromDay && inRange(fromDay)) {
        // Both ends folded into the same parent row: nothing to draw.
        if (from.row === to.row) continue
        edges.push({
          blockerId: blocker.id,
          taskId,
          fromRow: from.row,
          toRow: to.row,
          fromDay,
          toDay,
          late,
          dashed: from.hidden || to.hidden,
        })
      } else if (!to.hidden) {
        stubs.push({ taskId, row: to.row, day: toDay, blocker, late })
      }
    }
  }

  return {
    rows,
    range,
    scale,
    header: ganttHeader(range, scale, zoom),
    edges,
    stubs,
  }
}

interface Group {
  task: TaskRead
  context: boolean
  subtasks: TaskRead[]
}

/** Top-level tasks by position, each with its shown subtasks by position. Closed tasks are
 *  left out unless shown, and while filtering only matching tasks are; a parent stays (as
 *  context) while one of its subtasks is shown. */
function shownGroups(
  tasks: TaskRead[],
  {
    showClosed,
    matches,
  }: { showClosed: boolean; matches: ReadonlySet<string> | undefined },
): Group[] {
  const shown = (task: TaskRead) =>
    (showClosed || task.status !== TaskStatus.closed) &&
    (matches === undefined || matches.has(task.id))
  const byPosition = (a: TaskRead, b: TaskRead) => a.position - b.position

  const ids = new Set(tasks.map((task) => task.id))
  const subtasksOf = new Map<string, TaskRead[]>()
  const topLevel: TaskRead[] = []
  for (const task of tasks) {
    // A subtask whose parent isn't in the list gets a row of its own.
    if (task.parent && ids.has(task.parent.id)) {
      const siblings = subtasksOf.get(task.parent.id) ?? []
      siblings.push(task)
      subtasksOf.set(task.parent.id, siblings)
    } else {
      topLevel.push(task)
    }
  }

  return topLevel.sort(byPosition).flatMap((task) => {
    const subtasks = (subtasksOf.get(task.id) ?? [])
      .filter(shown)
      .sort(byPosition)
    if (!shown(task) && subtasks.length === 0) return []
    return [{ task, context: !shown(task), subtasks }]
  })
}

/** A task's shape from its own dates; a parent without any spans its dated subtasks. */
export function taskShape(
  task: Pick<TaskRead, "start_date" | "due_date"> | undefined,
  subtasks: Pick<TaskRead, "start_date" | "due_date">[] = [],
): GanttShape {
  const start = task?.start_date
  const due = task?.due_date
  if (start && due) return { kind: "bar", start, end: due }
  if (due) return { kind: "milestone", day: due }
  if (start) return { kind: "startMarker", day: start }
  const days = subtasks.flatMap((subtask) => spanOf(taskShape(subtask)) ?? [])
  if (days.length === 0) return { kind: "none" }
  days.sort()
  return { kind: "summary", start: days[0] ?? "", end: days.at(-1) ?? "" }
}

/** A shape's first and last day. */
export function spanOf(
  shape: GanttShape | undefined,
): [string, string] | undefined {
  switch (shape?.kind) {
    case "bar":
    case "summary":
      return [shape.start, shape.end]
    case "milestone":
    case "startMarker":
      return [shape.day, shape.day]
    default:
      return undefined
  }
}

/** How far from today the timeline reaches at most. Dates beyond (typos like 2206) don't
 *  stretch it over centuries: their rows get a marker at the edge that opens the task. */
const RANGE_LIMIT_DAYS = 2 * 365

/** The days from the earliest to the latest date, padded by two weeks and always with today;
 *  then widened to whole weeks, so header cells aren't cut off. At month zoom it covers whole
 *  months first, then whole weeks around them: the weeks are labelled, the few days of a
 *  month beyond the edge aren't. The padding alone makes it at least four weeks wide. Dates
 *  more than RANGE_LIMIT_DAYS from today don't count. */
export function ganttRange(
  dates: string[],
  zoom: Zoom,
  today: string,
): GanttRange {
  const earliest = shiftDay(today, -RANGE_LIMIT_DAYS)
  const latest = shiftDay(today, RANGE_LIMIT_DAYS)
  const near = dates.filter((day) => day >= earliest && day <= latest)
  const sorted = [...near, today].sort()
  let first = shiftDay(sorted[0] ?? today, -14)
  let last = shiftDay(sorted.at(-1) ?? today, 14)
  if (zoom === "month") {
    first = shiftMonth(first, 0)
    last = shiftDay(shiftMonth(last, 1), -1)
  }
  const start = startOfWeek(parseIsoDate(first))
  const end = endOfWeek(parseIsoDate(last))
  return { start, end, days: daysBetween(start, end) + 1 }
}

/** Positions in pixels from the range's first day. */
function ganttScale(range: GanttRange, zoom: Zoom): GanttScale {
  const pxPerDay = PX_PER_DAY[zoom]
  return {
    pxPerDay,
    width: range.days * pxPerDay,
    x: (day) => daysBetween(range.start, day) * pxPerDay,
    day: (x) => shiftDay(range.start, Math.floor(x / pxPerDay)),
  }
}

const periodStart: Record<HeaderUnit, (day: string) => string> = {
  day: (day) => day,
  week: (day) => startOfWeek(parseIsoDate(day)),
  month: (day) => `${day.slice(0, 7)}-01`,
}

// Days under their weeks at week zoom, weeks under their months at month zoom.
const headerUnits: Record<Zoom, [HeaderUnit, HeaderUnit]> = {
  week: ["week", "day"],
  month: ["month", "week"],
}

function ganttHeader(
  range: GanttRange,
  scale: GanttScale,
  zoom: Zoom,
): GanttHeader {
  const [top, bottom] = headerUnits[zoom]
  return {
    top: headerCells(range, scale, top),
    bottom: headerCells(range, scale, bottom),
  }
}

function headerCells(
  range: GanttRange,
  scale: GanttScale,
  unit: HeaderUnit,
): HeaderCell[] {
  const cells: HeaderCell[] = []
  let period = ""
  for (const day of eachDay(range.start, range.end)) {
    const cell = cells.at(-1)
    if (cell && periodStart[unit](day) === period) {
      cell.width += scale.pxPerDay
      continue
    }
    period = periodStart[unit](day)
    cells.push({
      unit,
      start: day,
      x: scale.x(day),
      width: scale.pxPerDay,
      cut: day !== period,
    })
  }
  // The last period may run on past the range's end.
  const last = cells.at(-1)
  if (last && periodStart[unit](shiftDay(range.end, 1)) === period) {
    last.cut = true
  }
  return cells
}

/** The tasks `source` may become a blocker of: not itself, not already linked either way,
 *  and not one it waits on through other tasks (that would close a circle). The backend
 *  checks again. */
export function linkTargets(
  tasks: TaskRead[],
  source: TaskRead,
): ReadonlySet<string> {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const upstream = new Set<string>()
  const queue = [source]
  for (let task = queue.pop(); task; task = queue.pop()) {
    for (const blocker of task.blocked_by) {
      if (upstream.has(blocker.id)) continue
      upstream.add(blocker.id)
      const next = byId.get(blocker.id)
      if (next) queue.push(next)
    }
  }
  return new Set(
    tasks
      .filter(
        (task) =>
          task.id !== source.id &&
          !upstream.has(task.id) &&
          !task.blocked_by.some((blocker) => blocker.id === source.id),
      )
      .map((task) => task.id),
  )
}

/** The row under `y` (pixels from the first row's top), if there is one. */
export function rowAt(
  rows: GanttRow[],
  y: number,
  rowHeight: number,
): GanttRow | undefined {
  if (y < 0) return undefined
  return rows[Math.floor(y / rowHeight)]
}

/** The shown tasks a link drawn from `source` may end on: those in `linkTargets` with a
 *  shape. An undated task can't take one: there'd be no arrow to show it (its task page can
 *  still link it). */
export function dropTargets(
  rows: GanttRow[],
  tasks: TaskRead[],
  source: TaskRead,
): ReadonlySet<string> {
  const targets = linkTargets(tasks, source)
  return new Set(
    rows
      .filter((row) => row.shape.kind !== "none" && targets.has(row.task.id))
      .map((row) => row.task.id),
  )
}

/** A link being added or removed: shown as if saved until the save settles. */
export interface LinkChange {
  blocker: TaskLink
  taskId: string
  add: boolean
}

/** The tasks with links that are being added or removed, so arrows show (or vanish) at
 *  once. */
export function withLinks(
  tasks: TaskRead[],
  changes: Iterable<LinkChange>,
): TaskRead[] {
  const byTask = new Map<string, LinkChange[]>()
  for (const change of changes) {
    byTask.set(change.taskId, [...(byTask.get(change.taskId) ?? []), change])
  }
  if (byTask.size === 0) return tasks
  return tasks.map((task) => {
    const own = byTask.get(task.id)
    if (!own) return task
    let blockedBy = task.blocked_by
    for (const { blocker, add } of own) {
      blockedBy = blockedBy.filter((link) => link.id !== blocker.id)
      if (add) blockedBy = [...blockedBy, blocker]
    }
    return { ...task, blocked_by: blockedBy }
  })
}

/** Per task, the late links it's part of: the blockers it starts before the due date of,
 *  and the tasks that start before its own due date. */
export interface LateNotes {
  startsBefore: string[]
  startedBefore: string[]
}

/** The late links' keys by task, for the bars' tooltips. */
export function lateNotes(
  { edges, stubs }: Pick<Gantt, "edges" | "stubs">,
  tasks: TaskRead[],
): ReadonlyMap<string, LateNotes> {
  const keys = new Map(tasks.map((task) => [task.id, task.key]))
  const notes = new Map<string, LateNotes>()
  const of = (taskId: string) => {
    let note = notes.get(taskId)
    if (!note) {
      note = { startsBefore: [], startedBefore: [] }
      notes.set(taskId, note)
    }
    return note
  }
  for (const edge of edges) {
    if (!edge.late) continue
    const blocker = keys.get(edge.blockerId)
    const task = keys.get(edge.taskId)
    if (blocker) of(edge.taskId).startsBefore.push(blocker)
    if (task) of(edge.blockerId).startedBefore.push(task)
  }
  // The blocker isn't shown: only the task gets the note.
  for (const stub of stubs) {
    if (stub.late) of(stub.taskId).startsBefore.push(stub.blocker.key)
  }
  return notes
}

export interface TaskDates {
  start_date: string | null
  due_date: string | null
}

/** Moves a task's dates by `days`; a missing date stays missing. */
export function moved(task: TaskDates, days: number): TaskDates {
  return {
    start_date: task.start_date && shiftDay(task.start_date, days),
    due_date: task.due_date && shiftDay(task.due_date, days),
  }
}

/** Moves one end of a bar by `days`, no further than the other end. A milestone or start
 *  marker has only the one date, which moves. */
export function resized(
  task: TaskDates,
  edge: "start" | "due",
  days: number,
): TaskDates {
  const { start_date: start, due_date: due } = task
  if (!start || !due) return moved(task, days)
  // ISO date strings: Math.min and Math.max would turn them into NaN.
  if (edge === "start") {
    const day = shiftDay(start, days)
    // biome-ignore lint/complexity/useMathMinMax: compares strings, see above
    return { start_date: day < due ? day : due, due_date: due }
  }
  const day = shiftDay(due, days)
  // biome-ignore lint/complexity/useMathMinMax: compares strings, see above
  return { start_date: start, due_date: day > start ? day : start }
}

/** The dates a drag over an undated track sets, in whichever direction it went (a click
 *  gives a one-day bar). */
export function drawn(from: string, to: string): TaskDates {
  return from <= to
    ? { start_date: from, due_date: to }
    : { start_date: to, due_date: from }
}

/** What a drag on a bar changes: the whole bar (the middle) or one end. */
export type Grip = "move" | "start" | "due"

/** The dates after dragging a bar's middle or one of its ends by `days`. */
export function dragged(task: TaskDates, grip: Grip, days: number): TaskDates {
  return grip === "move" ? moved(task, days) : resized(task, grip, days)
}

/** The dates that differ between `before` and `after`: what a save sends. */
export function changedDates(
  before: TaskDates,
  after: TaskDates,
): Partial<TaskDates> {
  const changes: Partial<TaskDates> = {}
  if (after.start_date !== before.start_date)
    changes.start_date = after.start_date
  if (after.due_date !== before.due_date) changes.due_date = after.due_date
  return changes
}

/** The tasks with the dates a drag or an unsaved edit shows instead of the saved ones, so
 *  bars, arrows, brackets and the range all follow it. */
export function withDates(
  tasks: TaskRead[],
  pending: ReadonlyMap<string, TaskDates>,
): TaskRead[] {
  if (pending.size === 0) return tasks
  return tasks.map((task) => {
    const dates = pending.get(task.id)
    return dates ? { ...task, ...dates } : task
  })
}

/** Per assignee, the days within the task's dates on which they're away; whole and partial
 *  days apart. Weekends and holidays are everyone's background, so they don't count here. */
export function barAbsences(
  task: Pick<TaskRead, "start_date" | "due_date" | "assignees">,
  absences: AbsenceRead[],
): AssigneeAbsences[] {
  const span = spanOf(taskShape(task))
  if (!span || absences.length === 0) return []
  const days = eachDay(...span)
  return task.assignees.flatMap((user) => {
    const whole: string[] = []
    const partial: string[] = []
    const found = new Map<string, AbsenceRead>()
    for (const day of days) {
      const away = absencesOn(absences, user.id, day)
      if (away.length === 0) continue
      for (const absence of away) found.set(absence.id, absence)
      if (away.some((absence) => partOn(absence, day) === undefined)) {
        whole.push(day)
      } else {
        partial.push(day)
      }
    }
    return found.size > 0
      ? [{ user, whole, partial, absences: [...found.values()] }]
      : []
  })
}

/** The rows with their assignees' absences: for absences that arrive after the chart is
 *  built (they're fetched for its range). */
export function withAbsences(
  rows: GanttRow[],
  absences: AbsenceRead[],
): GanttRow[] {
  if (absences.length === 0) return rows
  return rows.map((row) => ({
    ...row,
    absences: barAbsences(row.task, absences),
  }))
}

/** A stretch of consecutive days on a bar on which an assignee is away. */
export interface AbsenceRun {
  start: string
  end: string
  /** Away for part of the day only; with several assignees, a day on which anyone is away
   *  all day is a whole day. */
  partial: boolean
}

/** The days on a bar on which anyone of its assignees is away, as runs to hatch. */
export function absenceRuns(absences: AssigneeAbsences[]): AbsenceRun[] {
  const whole = new Set(absences.flatMap((entry) => entry.whole))
  const days = new Set([
    ...whole,
    ...absences.flatMap((entry) => entry.partial),
  ])
  const runs: AbsenceRun[] = []
  for (const day of [...days].sort()) {
    const partial = !whole.has(day)
    const run = runs.at(-1)
    if (run && run.partial === partial && shiftDay(run.end, 1) === day) {
      run.end = day
    } else {
      runs.push({ start: day, end: day, partial })
    }
  }
  return runs
}

/** An assignee whose absences put a task at risk. */
export interface AbsenceWarning {
  user: UserRef
  /** Away all day on the due date. */
  onDue: boolean
  /** Away all day on more than half the task's working days. */
  mostDays: boolean
}

/** The assignees away all day on the task's due date or on more than half its working days
 *  (weekdays from its start to its due date that aren't holidays). A partial day doesn't
 *  count: they're there for the rest of it. */
export function absenceWarnings(
  task: Pick<TaskRead, "start_date" | "due_date">,
  absences: AssigneeAbsences[],
  holidays: { has(day: string): boolean },
): AbsenceWarning[] {
  const span = spanOf(taskShape(task))
  if (!span || absences.length === 0) return []
  const workingDays = eachDay(...span).filter(
    (day) => !isWeekend(day) && !holidays.has(day),
  )
  const due = task.due_date
  return absences.flatMap(({ user, whole }) => {
    const away = new Set(whole)
    const onDue = due ? away.has(due) : false
    const awayDays = workingDays.filter((day) => away.has(day)).length
    const mostDays = awayDays * 2 > workingDays.length
    return onDue || mostDays ? [{ user, onDue, mostDays }] : []
  })
}

/** How far an in-progress bar is filled: the logged time over the estimate, at most all of
 *  it. Without an estimate there's nothing to measure: undefined (drawn solid). */
export function barProgress(
  task: Pick<TaskRead, "estimate_minutes" | "logged_minutes">,
): number | undefined {
  const estimate = task.estimate_minutes
  if (!estimate || estimate <= 0) return undefined
  return Math.min(1, Math.max(0, task.logged_minutes / estimate))
}

/** The share of a parent's subtasks that are finished (done or closed), for its thin bar;
 *  undefined for a task without subtasks. */
export function subtaskShare(
  task: Pick<TaskRead, "subtask_count" | "subtask_done_count">,
): number | undefined {
  if (!(task.subtask_count > 0)) return undefined
  return Math.min(1, task.subtask_done_count / task.subtask_count)
}

/** The days an open task is past its due date: from the day after it up to today. */
export function overdueSpan(
  task: Pick<TaskRead, "status" | "due_date">,
  today: string,
): { start: string; end: string; days: number } | undefined {
  const due = task.due_date
  if (!isOpen(task.status) || !due || due >= today) return undefined
  return { start: shiftDay(due, 1), end: today, days: daysBetween(due, today) }
}

/** The part of the timeline in view (not under the label column), in pixels from its first
 *  day. */
export interface Viewport {
  left: number
  right: number
}

/** Where a row's shape lies when none of it is in view: before or after the visible part,
 *  with its first and last day. Undefined while any of it shows (an overdue piece counts),
 *  for a row without dates, and before the viewport has a width. */
export function offscreen(
  row: Pick<GanttRow, "task" | "shape">,
  scale: GanttScale,
  today: string,
  viewport: Viewport,
): { side: "before" | "after"; span: [string, string] } | undefined {
  const span = spanOf(row.shape)
  if (!span || viewport.right <= viewport.left) return undefined
  const last = overdueSpan(row.task, today)?.end ?? span[1]
  if (scale.x(last) + scale.pxPerDay <= viewport.left) {
    return { side: "before", span }
  }
  if (scale.x(span[0]) >= viewport.right) return { side: "after", span }
  return undefined
}

/** What a row's second line says besides the title: the shape's dates and short notes. */
export interface RowNotes {
  /** The shape's first and last day (the same for a milestone, a start marker or a one-day
   *  bar); undefined without dates. */
  dates: [string, string] | undefined
  milestone: boolean
  /** Days past the due date; 0 when it isn't overdue. */
  overdueDays: number
  /** Waits on a blocker that isn't finished. */
  blocked: boolean
  paused: boolean
  /** Finished and all subtasks, for a parent. */
  subtasks: { done: number; total: number } | undefined
}

export function rowNotes(
  row: Pick<GanttRow, "task" | "shape">,
  today: string,
): RowNotes {
  const { task, shape } = row
  return {
    dates: spanOf(shape),
    milestone: shape.kind === "milestone",
    overdueDays: overdueSpan(task, today)?.days ?? 0,
    blocked: openBlockers(task).length > 0,
    paused: task.status === "paused",
    subtasks:
      task.subtask_count > 0
        ? { done: task.subtask_done_count, total: task.subtask_count }
        : undefined,
  }
}

/** Days from `from` to `to`, negative when `to` is earlier. Counted in calendar days, so a
 *  daylight saving change doesn't skew it. */
export function daysBetween(from: string, to: string): number {
  return differenceInCalendarDays(parseIsoDate(to), parseIsoDate(from))
}

function shiftDay(day: string, days: number): string {
  return toIsoDate(addDays(parseIsoDate(day), days))
}

function eachDay(start: string, end: string): string[] {
  return Array.from({ length: daysBetween(start, end) + 1 }, (_, index) =>
    shiftDay(start, index),
  )
}
