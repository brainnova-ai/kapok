import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import {
  type AbsenceRead,
  type TaskRead,
  TaskStatus,
  type UserRef,
} from "@/api/generated/model"

import {
  absenceRuns,
  absenceWarnings,
  barAbsences,
  barProgress,
  buildGantt,
  changedDates,
  daysBetween,
  dragged,
  drawn,
  dropTargets,
  type GanttInput,
  ganttRange,
  lateNotes,
  linkTargets,
  moved,
  offscreen,
  overdueSpan,
  resized,
  rowAt,
  rowNotes,
  subtaskShare,
  taskShape,
  withAbsences,
  withDates,
  withLinks,
} from "./gantt"

const today = "2026-10-20" // a Tuesday

let position = 0
function task(id: string, fields: Partial<TaskRead> = {}): TaskRead {
  position += 1
  return {
    id,
    key: id.toUpperCase(),
    title: id,
    status: TaskStatus.not_started,
    parent: null,
    start_date: null,
    due_date: null,
    position,
    assignees: [],
    blocked_by: [],
    ...fields,
  } as TaskRead
}

function subtask(
  id: string,
  parent: TaskRead,
  fields: Partial<TaskRead> = {},
): TaskRead {
  const { key, title } = parent
  return task(id, { parent: { id: parent.id, key, title }, ...fields })
}

function blockedBy(...blockers: TaskRead[]): TaskRead["blocked_by"] {
  return blockers.map(({ id, key, title, status }) => ({
    id,
    key,
    title,
    status,
  }))
}

function gantt(tasks: TaskRead[], input: Partial<GanttInput> = {}) {
  return buildGantt({ tasks, zoom: "week", today, ...input })
}

function rowIds(tasks: TaskRead[], input: Partial<GanttInput> = {}) {
  return gantt(tasks, input).rows.map((row) => row.task.id)
}

describe("rows", () => {
  const second = task("second", { position: 2 })
  const first = task("first", { position: 1 })
  const subB = subtask("subB", first, { position: 2 })
  const subA = subtask("subA", first, { position: 1 })
  const tasks = [subB, second, subA, first]

  it("lists top-level tasks by position, each followed by its subtasks", () => {
    expect(rowIds(tasks)).toEqual(["first", "subA", "subB", "second"])
    const [parent, child] = gantt(tasks).rows
    expect(parent).toMatchObject({ depth: 0, expandable: true })
    expect(child).toMatchObject({ depth: 1, expandable: false })
  })

  it("folds away the subtasks of collapsed parents", () => {
    const { rows } = gantt(tasks, { collapsed: new Set(["first"]) })
    expect(rows.map((row) => row.task.id)).toEqual(["first", "second"])
    expect(rows[0]).toMatchObject({ collapsed: true, expandable: true })
    // Collapsing a task without subtasks does nothing.
    expect(
      gantt(tasks, { collapsed: new Set(["second"]) }).rows[3],
    ).toMatchObject({
      collapsed: false,
    })
  })

  it("hides closed tasks unless they're shown, keeping parents of shown subtasks", () => {
    const closed = { status: TaskStatus.closed }
    const parent = task("parent", closed)
    const open = subtask("open", parent)
    const closedSub = subtask("closedSub", parent, closed)
    const other = task("other")
    const finished = task("finished", closed)
    const tasks = [parent, open, closedSub, other, finished]

    const { rows } = gantt(tasks)
    expect(rows.map((row) => row.task.id)).toEqual(["parent", "open", "other"])
    expect(rows[0]?.context).toBe(true)
    expect(rows[2]?.context).toBe(false)

    expect(rowIds(tasks, { showClosed: true })).toEqual([
      "parent",
      "open",
      "closedSub",
      "other",
      "finished",
    ])
    expect(gantt(tasks, { showClosed: true }).rows[0]?.context).toBe(false)
  })

  it("isn't expandable when all its subtasks are hidden", () => {
    const parent = task("parent")
    const done = subtask("done", parent, { status: TaskStatus.closed })
    expect(gantt([parent, done]).rows).toEqual([
      expect.objectContaining({ expandable: false, collapsed: false }),
    ])
  })

  it("shows matching tasks and greys the parents of matching subtasks", () => {
    const parent = task("parent")
    const hit = subtask("hit", parent)
    const miss = subtask("miss", parent)
    const matching = task("matching")
    const matchingSub = subtask("matchingSub", matching)
    const other = task("other")
    const tasks = [parent, hit, miss, matching, matchingSub, other]

    const { rows } = gantt(tasks, {
      matches: new Set(["hit", "matching", "matchingSub"]),
    })
    expect(rows.map((row) => [row.task.id, row.context])).toEqual([
      ["parent", true],
      ["hit", false],
      ["matching", false],
      ["matchingSub", false],
    ])
    // A matching parent shows without its non-matching subtasks.
    expect(rowIds(tasks, { matches: new Set(["parent"]) })).toEqual(["parent"])
  })

  it("gives subtasks whose parent isn't listed a row of their own", () => {
    const orphan = task("orphan", {
      parent: { id: "gone", key: "GONE", title: "gone" },
    })
    expect(gantt([orphan]).rows[0]).toMatchObject({ depth: 0 })
  })
})

describe("shapes", () => {
  it("draws a bar, a milestone, a start marker or nothing from the own dates", () => {
    expect(
      taskShape({ start_date: "2026-10-05", due_date: "2026-10-09" }),
    ).toEqual({ kind: "bar", start: "2026-10-05", end: "2026-10-09" })
    expect(taskShape({ start_date: null, due_date: "2026-10-09" })).toEqual({
      kind: "milestone",
      day: "2026-10-09",
    })
    expect(taskShape({ start_date: "2026-10-05", due_date: null })).toEqual({
      kind: "startMarker",
      day: "2026-10-05",
    })
    expect(taskShape({ start_date: null, due_date: null })).toEqual({
      kind: "none",
    })
  })

  it("spans an undated parent over its shown, dated subtasks, also when collapsed", () => {
    const parent = task("parent")
    const tasks = [
      parent,
      subtask("bar", parent, {
        start_date: "2026-10-05",
        due_date: "2026-10-09",
      }),
      subtask("milestone", parent, { due_date: "2026-10-14" }),
      subtask("undated", parent),
      subtask("closed", parent, {
        status: TaskStatus.closed,
        due_date: "2026-12-01",
      }),
    ]
    const summary = { kind: "summary", start: "2026-10-05", end: "2026-10-14" }
    expect(gantt(tasks).rows[0]?.shape).toEqual(summary)
    expect(
      gantt(tasks, { collapsed: new Set(["parent"]) }).rows[0]?.shape,
    ).toEqual(summary)
    expect(gantt(tasks, { showClosed: true }).rows[0]?.shape).toMatchObject({
      end: "2026-12-01",
    })
  })

  it("keeps a parent's own dates over its subtasks'", () => {
    const parent = task("parent", { due_date: "2026-10-30" })
    const child = subtask("child", parent, { start_date: "2026-10-01" })
    expect(gantt([parent, child]).rows[0]?.shape).toEqual({
      kind: "milestone",
      day: "2026-10-30",
    })
  })
})

describe("range and scale", () => {
  it("pads the dates by two weeks, always contains today and ends on whole weeks", () => {
    // 2026-10-20 - 14 = Tue 06.10. → Mon 05.10.; 2026-11-20 + 14 = Fri 04.12. → Sun 06.12.
    expect(ganttRange(["2026-11-20", "2026-11-02"], "week", today)).toEqual({
      start: "2026-10-05",
      end: "2026-12-06",
      days: 63,
    })
    // Today lies after every date.
    expect(ganttRange(["2026-06-10"], "week", today)).toMatchObject({
      start: "2026-05-25",
      end: "2026-11-08",
    })
  })

  it("leaves out dates more than two years from today", () => {
    expect(ganttRange(["2206-01-01", "2026-11-20"], "week", today)).toEqual(
      ganttRange(["2026-11-20"], "week", today),
    )
    expect(ganttRange(["1999-12-31"], "week", today)).toEqual(
      ganttRange([], "week", today),
    )
  })

  it("is at least four weeks wide without any dates", () => {
    const range = ganttRange([], "week", today)
    expect(range).toEqual({ start: "2026-10-05", end: "2026-11-08", days: 35 })
    expect(range.days).toBeGreaterThanOrEqual(28)
  })

  it("covers whole months at month zoom, widened to whole weeks", () => {
    // October starts on a Thursday, December ends on one.
    expect(ganttRange(["2026-11-20"], "month", today)).toEqual({
      start: "2026-09-28",
      end: "2027-01-03",
      days: 98,
    })
  })

  it("takes the dates of folded subtasks, so collapsing doesn't move the timeline", () => {
    const parent = task("parent", { due_date: "2026-10-21" })
    const child = subtask("child", parent, { due_date: "2027-01-15" })
    const open = gantt([parent, child]).range
    expect(
      gantt([parent, child], { collapsed: new Set(["parent"]) }).range,
    ).toEqual(open)
    expect(open.end).toBe("2027-01-31")
  })

  it("maps days to pixels and back", () => {
    const { range, scale } = gantt([])
    expect(scale.pxPerDay).toBe(18)
    expect(scale.width).toBe(35 * 18)
    expect(scale.x(range.start)).toBe(0)
    expect(scale.x("2026-10-20")).toBe(15 * 18)
    expect(scale.day(270)).toBe("2026-10-20")
    expect(scale.day(287)).toBe("2026-10-20")
    expect(scale.day(288)).toBe("2026-10-21")
    expect(scale.day(-1)).toBe("2026-10-04")
    for (const zoom of ["week", "month"] as const) {
      const { range, scale } = gantt([], { zoom })
      for (
        let day = range.start;
        day <= range.end;
        day = scale.day(scale.x(day) + scale.pxPerDay)
      ) {
        expect(scale.day(scale.x(day))).toBe(day)
      }
    }
  })

  it("makes a day wider the closer the zoom", () => {
    expect(gantt([], { zoom: "week" }).scale.pxPerDay).toBe(18)
    expect(gantt([], { zoom: "month" }).scale.pxPerDay).toBe(6)
  })

  it("splits the header into days under weeks at week zoom, weeks under months at month zoom", () => {
    const week = gantt([], { zoom: "week" }).header
    expect(week.top.map((cell) => [cell.unit, cell.start, cell.width])).toEqual(
      [
        ["week", "2026-10-05", 7 * 18],
        ["week", "2026-10-12", 7 * 18],
        ["week", "2026-10-19", 7 * 18],
        ["week", "2026-10-26", 7 * 18],
        ["week", "2026-11-02", 7 * 18],
      ],
    )
    expect(week.bottom).toHaveLength(35)
    expect(week.bottom[15]).toEqual({
      unit: "day",
      start: "2026-10-20",
      x: 15 * 18,
      width: 18,
      cut: false,
    })
    expect(week.top.some((cell) => cell.cut)).toBe(false)

    const month = gantt([task("late", { due_date: "2026-12-30" })], {
      zoom: "month",
    }).header
    // October starts on a Thursday: the range starts on that week's Monday, with three
    // days of September (too narrow for its name).
    expect(month.top.map((cell) => [cell.start, cell.width, cell.cut])).toEqual(
      [
        ["2026-09-28", 3 * 6, true],
        ["2026-10-01", 31 * 6, false],
        ["2026-11-01", 30 * 6, false],
        ["2026-12-01", 31 * 6, false],
        ["2027-01-01", 31 * 6, false],
      ],
    )
    expect(month.bottom.slice(0, 2)).toEqual([
      { unit: "week", start: "2026-09-28", x: 0, width: 7 * 6, cut: false },
      { unit: "week", start: "2026-10-05", x: 7 * 6, width: 7 * 6, cut: false },
    ])
    expect(month.bottom.at(-1)?.start).toBe("2027-01-25")
  })

  it("keeps every week whole at month zoom", () => {
    // November ends on a Monday: its last week runs on into December.
    const { header } = gantt([task("due", { due_date: "2026-11-10" })], {
      zoom: "month",
    })
    expect(header.bottom.at(-1)).toEqual({
      unit: "week",
      start: "2026-11-30",
      x: 9 * 7 * 6,
      width: 7 * 6,
      cut: false,
    })
    expect(header.bottom.every((cell) => cell.width === 7 * 6)).toBe(true)
    expect(header.top.at(-1)).toMatchObject({
      start: "2026-12-01",
      width: 6 * 6,
      cut: true,
    })
  })
})

describe("offscreen", () => {
  // The range runs from 05.10. to 08.11.; 12.10. to 25.10. are in view.
  const { scale } = gantt([])
  const viewport = { left: scale.x("2026-10-12"), right: scale.x("2026-10-26") }
  function where(fields: Partial<TaskRead>) {
    const shown = task("shown", { status: TaskStatus.done, ...fields })
    return offscreen(
      { task: shown, shape: taskShape(shown) },
      scale,
      today,
      viewport,
    )
  }

  it("says on which side a shape out of view lies, with its days", () => {
    expect(where({ start_date: "2026-10-05", due_date: "2026-10-11" })).toEqual(
      { side: "before", span: ["2026-10-05", "2026-10-11"] },
    )
    expect(where({ due_date: "2026-10-26" })).toEqual({
      side: "after",
      span: ["2026-10-26", "2026-10-26"],
    })
    expect(where({ start_date: "2026-11-02" })).toMatchObject({ side: "after" })
  })

  it("leaves a shape alone while any of it is in view, its overdue piece too", () => {
    expect(where({ start_date: "2026-10-05", due_date: "2026-10-12" })).toBe(
      undefined,
    )
    expect(where({ start_date: "2026-10-25", due_date: "2026-11-02" })).toBe(
      undefined,
    )
    expect(where({ start_date: "2026-10-01", due_date: "2026-11-30" })).toBe(
      undefined,
    )
    // Open and due on 09.10.: its piece runs up to today, 20.10.
    expect(
      where({
        status: TaskStatus.in_progress,
        start_date: "2026-10-05",
        due_date: "2026-10-09",
      }),
    ).toBe(undefined)
  })

  it("has nothing to say without dates or before the chart is measured", () => {
    expect(where({})).toBe(undefined)
    const shown = task("measured", {
      status: TaskStatus.done,
      due_date: "2026-10-06",
    })
    expect(
      offscreen({ task: shown, shape: taskShape(shown) }, scale, today, {
        left: 0,
        right: 0,
      }),
    ).toBe(undefined)
  })
})

describe("edges", () => {
  const blocker = task("blocker", {
    start_date: "2026-10-01",
    due_date: "2026-10-10",
  })

  it("runs from the blocker's end to the task's start", () => {
    const next = task("next", {
      start_date: "2026-10-12",
      due_date: "2026-10-15",
      blocked_by: blockedBy(blocker),
    })
    expect(gantt([blocker, next]).edges).toEqual([
      {
        blockerId: "blocker",
        taskId: "next",
        fromRow: 0,
        toRow: 1,
        fromDay: "2026-10-10",
        toDay: "2026-10-12",
        late: false,
        dashed: false,
      },
    ])
  })

  it("is late when the task starts before the blocker is due, not on the same day", () => {
    const early = task("early", {
      start_date: "2026-10-08",
      due_date: "2026-10-20",
      blocked_by: blockedBy(blocker),
    })
    const sameDay = task("sameDay", {
      due_date: "2026-10-10",
      blocked_by: blockedBy(blocker),
    })
    const { edges } = gantt([blocker, early, sameDay])
    expect(edges.map((edge) => [edge.taskId, edge.toDay, edge.late])).toEqual([
      ["early", "2026-10-08", true],
      ["sameDay", "2026-10-10", false],
    ])
  })

  it("isn't late once the blocker or the task is finished", () => {
    const done = task("done", {
      due_date: "2026-10-10",
      status: TaskStatus.done,
    })
    const early = task("early", {
      start_date: "2026-10-08",
      blocked_by: blockedBy(done),
    })
    const finished = task("finished", {
      start_date: "2026-10-08",
      status: TaskStatus.closed,
      blocked_by: blockedBy(blocker),
    })
    const { edges } = gantt([blocker, done, early, finished], {
      showClosed: true,
    })
    expect(edges.map((edge) => [edge.taskId, edge.late])).toEqual([
      ["early", false],
      ["finished", false],
    ])
  })

  it("uses the start of a blocker without due date and a summary's span", () => {
    const started = task("started", { start_date: "2026-10-14" })
    const parent = task("parent")
    const child = subtask("child", parent, { due_date: "2026-10-16" })
    const next = task("next", {
      start_date: "2026-10-15",
      blocked_by: blockedBy(started, parent),
    })
    const { edges } = gantt([started, parent, child, next])
    expect(
      edges.map((edge) => [edge.blockerId, edge.fromDay, edge.late]),
    ).toEqual([
      ["started", "2026-10-14", false],
      ["parent", "2026-10-16", true],
    ])
  })

  it("becomes a stub with the blocker's key when the blocker isn't shown", () => {
    const closed = task("closed", {
      status: TaskStatus.closed,
      due_date: "2026-10-30",
    })
    const filtered = task("filtered", { due_date: "2026-10-30" })
    const undated = task("undated")
    const next = task("next", {
      start_date: "2026-10-12",
      due_date: "2026-10-20",
      blocked_by: [
        ...blockedBy(closed, filtered, undated),
        { id: "elsewhere", key: "ELSE", title: "", status: "in_progress" },
      ],
    })
    const tasks = [closed, filtered, undated, next]
    const matches = new Set(["undated", "next"])
    const { edges, stubs } = gantt(tasks, { matches })
    expect(edges).toEqual([])
    expect(
      stubs.map((stub) => [stub.blocker.key, stub.row, stub.day, stub.late]),
    ).toEqual([
      // Closed: it no longer blocks, so starting before its due date isn't late.
      ["CLOSED", 1, "2026-10-12", false],
      ["FILTERED", 1, "2026-10-12", true],
      ["UNDATED", 1, "2026-10-12", false],
      ["ELSE", 1, "2026-10-12", false],
    ])
    // Without the filter and with closed tasks shown, both get arrows.
    expect(
      gantt(tasks, { showClosed: true }).edges.map((edge) => edge.blockerId),
    ).toEqual(["closed", "filtered"])
  })

  it("gives a blocker beyond the timeline a stub, and a task beyond it nothing", () => {
    const far = task("far", { due_date: "2206-03-01" })
    const next = task("next", {
      start_date: "2026-10-12",
      blocked_by: blockedBy(far),
    })
    const later = task("later", {
      start_date: "2206-03-02",
      blocked_by: blockedBy(next),
    })
    const { edges, stubs } = gantt([far, next, later])
    expect(edges).toEqual([])
    expect(stubs.map((stub) => [stub.taskId, stub.blocker.key])).toEqual([
      ["next", "FAR"],
    ])
  })

  it("draws nothing for a task without dates", () => {
    const undated = task("undated", { blocked_by: blockedBy(blocker) })
    const { edges, stubs } = gantt([blocker, undated])
    expect(edges).toEqual([])
    expect(stubs).toEqual([])
  })

  it("attaches a link inside a collapsed parent to the parent's row, dashed", () => {
    const parent = task("parent")
    const first = subtask("first", parent, { due_date: "2026-10-12" })
    const second = subtask("second", parent, {
      start_date: "2026-10-13",
      blocked_by: blockedBy(first),
    })
    const after = task("after", {
      start_date: "2026-10-20",
      blocked_by: blockedBy(first),
    })
    const before = task("before", { due_date: "2026-10-01" })
    const later = subtask("later", parent, {
      start_date: "2026-10-05",
      blocked_by: blockedBy(before),
    })
    const tasks = [before, parent, first, second, later, after]

    const open = gantt(tasks).edges
    expect(open.every((edge) => !edge.dashed)).toBe(true)
    expect(open).toHaveLength(3)

    const { edges, stubs } = gantt(tasks, { collapsed: new Set(["parent"]) })
    // first → second both fold into the parent's row: no arrow.
    expect(
      edges.map((edge) => [
        edge.blockerId,
        edge.fromRow,
        edge.taskId,
        edge.toRow,
        edge.dashed,
      ]),
    ).toEqual([
      ["before", 2, "later", 0, true],
      ["first", 0, "after", 1, true],
    ])
    expect(edges[1]?.fromDay).toBe("2026-10-12")
    expect(stubs).toEqual([])
  })

  it("leaves out stubs for folded subtasks", () => {
    const parent = task("parent")
    const hidden = task("hidden", { status: TaskStatus.closed })
    const child = subtask("child", parent, {
      due_date: "2026-10-12",
      blocked_by: blockedBy(hidden),
    })
    expect(gantt([parent, child, hidden]).stubs).toHaveLength(1)
    expect(
      gantt([parent, child, hidden], { collapsed: new Set(["parent"]) }).stubs,
    ).toEqual([])
  })
})

describe("linkTargets", () => {
  // first ← second ← third: second waits on first, third on second.
  const first = task("first")
  const second = task("second", { blocked_by: blockedBy(first) })
  const third = task("third", { blocked_by: blockedBy(second) })
  const free = task("free", {
    blocked_by: [{ id: "gone", key: "GONE", title: "", status: "done" }],
  })
  const tasks = [first, second, third, free]

  it("leaves out itself, existing links either way and circles", () => {
    expect([...linkTargets(tasks, third)].sort()).toEqual(["free"])
    expect([...linkTargets(tasks, first)].sort()).toEqual(["free", "third"])
    expect([...linkTargets(tasks, second)].sort()).toEqual(["free"])
    expect([...linkTargets(tasks, free)].sort()).toEqual([
      "first",
      "second",
      "third",
    ])
  })
})

describe("drawing links", () => {
  const first = task("first", {
    start_date: "2026-10-19",
    due_date: "2026-10-23",
  })
  const second = task("second", {
    start_date: "2026-10-26",
    due_date: "2026-10-30",
    blocked_by: blockedBy(first),
  })
  const undated = task("undated")
  const milestone = task("milestone", { due_date: "2026-11-02" })
  const tasks = [first, second, undated, milestone]

  it("finds the row under a position", () => {
    const { rows } = gantt(tasks)
    expect(rowAt(rows, 0, 32)?.task.id).toBe("first")
    expect(rowAt(rows, 31, 32)?.task.id).toBe("first")
    expect(rowAt(rows, 32, 32)?.task.id).toBe("second")
    expect(rowAt(rows, 3 * 32 + 5, 32)?.task.id).toBe("milestone")
    expect(rowAt(rows, 4 * 32, 32)).toBeUndefined()
    expect(rowAt(rows, -1, 32)).toBeUndefined()
  })

  it("drops only on dated tasks the source may block", () => {
    const { rows } = gantt(tasks)
    // second is already linked, undated has no shape to point at.
    expect([...dropTargets(rows, tasks, first)]).toEqual(["milestone"])
    // first would close a circle.
    expect([...dropTargets(rows, tasks, second)]).toEqual(["milestone"])
    expect([...dropTargets(rows, tasks, milestone)].sort()).toEqual([
      "first",
      "second",
    ])
  })

  it("shows links being added or removed", () => {
    const [link] = blockedBy(milestone)
    if (!link) throw new Error("no link")
    const changed = withLinks(tasks, [
      { blocker: link, taskId: "first", add: true },
      { blocker: blockedBy(first)[0] ?? link, taskId: "second", add: false },
    ])

    expect(changed.find((t) => t.id === "first")?.blocked_by).toEqual([link])
    expect(changed.find((t) => t.id === "second")?.blocked_by).toEqual([])
    expect(changed.find((t) => t.id === "undated")).toBe(undated)
    expect(withLinks(tasks, [])).toBe(tasks)
  })
})

describe("lateNotes", () => {
  it("notes a late link on both tasks, and a stub's on the task alone", () => {
    const blocker = task("blocker", {
      start_date: "2026-10-19",
      due_date: "2026-10-28",
    })
    const hidden = task("hidden", {
      start_date: "2026-10-19",
      due_date: "2026-10-30",
    })
    const early = task("early", {
      start_date: "2026-10-26",
      due_date: "2026-11-06",
      blocked_by: blockedBy(blocker, hidden),
    })
    const onTime = task("onTime", {
      start_date: "2026-10-28",
      blocked_by: blockedBy(blocker),
    })
    const tasks = [blocker, hidden, early, onTime]
    const matches = new Set(["blocker", "early", "onTime"])

    const notes = lateNotes(gantt(tasks, { matches }), tasks)

    expect(notes.get("early")).toEqual({
      startsBefore: ["BLOCKER", "HIDDEN"],
      startedBefore: [],
    })
    expect(notes.get("blocker")).toEqual({
      startsBefore: [],
      startedBefore: ["EARLY"],
    })
    // Starting on the blocker's due date is fine.
    expect(notes.has("onTime")).toBe(false)
  })
})

describe("drag maths", () => {
  const bar = { start_date: "2026-10-12", due_date: "2026-10-16" }
  const milestone = { start_date: null, due_date: "2026-10-16" }
  const startMarker = { start_date: "2026-10-12", due_date: null }

  it("moves both dates of a bar, the one date of a milestone or start marker", () => {
    expect(moved(bar, 3)).toEqual({
      start_date: "2026-10-15",
      due_date: "2026-10-19",
    })
    expect(moved(bar, -12)).toEqual({
      start_date: "2026-09-30",
      due_date: "2026-10-04",
    })
    expect(moved(milestone, 1)).toEqual({
      start_date: null,
      due_date: "2026-10-17",
    })
    expect(moved(startMarker, -1)).toEqual({
      start_date: "2026-10-11",
      due_date: null,
    })
  })

  it("resizes one end, no further than the other", () => {
    expect(resized(bar, "start", -2)).toEqual({
      start_date: "2026-10-10",
      due_date: "2026-10-16",
    })
    expect(resized(bar, "due", 2)).toEqual({
      start_date: "2026-10-12",
      due_date: "2026-10-18",
    })
    expect(resized(bar, "start", 10)).toEqual({
      start_date: "2026-10-16",
      due_date: "2026-10-16",
    })
    expect(resized(bar, "due", -10)).toEqual({
      start_date: "2026-10-12",
      due_date: "2026-10-12",
    })
  })

  it("moves the one date when resizing a milestone or start marker", () => {
    expect(resized(milestone, "start", -2)).toEqual({
      start_date: null,
      due_date: "2026-10-14",
    })
    expect(resized(startMarker, "due", 2)).toEqual({
      start_date: "2026-10-14",
      due_date: null,
    })
  })

  it("gives an undated task the dragged days, in either direction", () => {
    expect(drawn("2026-10-12", "2026-10-14")).toEqual({
      start_date: "2026-10-12",
      due_date: "2026-10-14",
    })
    expect(drawn("2026-10-14", "2026-10-12")).toEqual({
      start_date: "2026-10-12",
      due_date: "2026-10-14",
    })
    expect(drawn("2026-10-12", "2026-10-12")).toEqual({
      start_date: "2026-10-12",
      due_date: "2026-10-12",
    })
  })

  it("moves the middle or resizes an end by grip", () => {
    expect(dragged(bar, "move", 2)).toEqual(moved(bar, 2))
    expect(dragged(bar, "start", -1)).toEqual(resized(bar, "start", -1))
    expect(dragged(bar, "due", 1)).toEqual(resized(bar, "due", 1))
  })

  it("saves only the dates that changed", () => {
    expect(changedDates(bar, moved(bar, 1))).toEqual({
      start_date: "2026-10-13",
      due_date: "2026-10-17",
    })
    expect(changedDates(bar, resized(bar, "due", 1))).toEqual({
      due_date: "2026-10-17",
    })
    expect(changedDates(bar, bar)).toEqual({})
    expect(changedDates({ start_date: null, due_date: null }, bar)).toEqual(bar)
  })

  it("shows pending dates over the saved ones", () => {
    const tasks = [
      task("a", bar),
      task("b", { start_date: null, due_date: null }),
    ]
    expect(withDates(tasks, new Map())).toBe(tasks)

    const shown = withDates(
      tasks,
      new Map([["b", { start_date: "2026-10-20", due_date: "2026-10-21" }]]),
    )
    expect(shown[0]).toBe(tasks[0])
    expect(shown[1]).toMatchObject({
      id: "b",
      start_date: "2026-10-20",
      due_date: "2026-10-21",
    })
  })
})

describe("absences on a bar", () => {
  const anna: UserRef = { id: "anna", name: "Anna", avatar_url: null }
  const ben: UserRef = { id: "ben", name: "Ben", avatar_url: null }
  const carl: UserRef = { id: "carl", name: "Carl", avatar_url: null }

  function absence(
    id: string,
    user: UserRef,
    start_date: string,
    end_date: string,
    partial: string[] = [],
  ): AbsenceRead {
    const partial_days = partial.map((date) => ({
      date,
      start: "08:00:00",
      end: "12:00:00",
      minutes: 240,
    }))
    return { id, user, start_date, end_date, partial_days } as AbsenceRead
  }

  const absences = [
    absence("vacation", anna, "2026-10-14", "2026-10-23"),
    absence("doctor", anna, "2026-10-12", "2026-10-12", ["2026-10-12"]),
    absence("morning", ben, "2026-10-13", "2026-10-13", ["2026-10-13"]),
    absence("sick", ben, "2026-10-13", "2026-10-13"),
    absence("course", ben, "2026-10-15", "2026-10-16", ["2026-10-16"]),
    absence("before", ben, "2026-10-01", "2026-10-02"),
    absence("unassigned", carl, "2026-10-12", "2026-10-16"),
  ]
  const work = {
    start_date: "2026-10-12",
    due_date: "2026-10-16",
    assignees: [anna, ben],
  }

  it("keeps whole and partial days apart per assignee", () => {
    const [annas, bens, ...rest] = barAbsences(work, absences)
    expect(rest).toEqual([])
    expect(annas).toMatchObject({
      user: anna,
      whole: ["2026-10-14", "2026-10-15", "2026-10-16"],
      partial: ["2026-10-12"],
    })
    expect(annas?.absences.map((a) => a.id).sort()).toEqual([
      "doctor",
      "vacation",
    ])
    // Sick all day beats the partial absence on the same day.
    expect(bens).toMatchObject({
      user: ben,
      whole: ["2026-10-13", "2026-10-15"],
      partial: ["2026-10-16"],
    })
    expect(bens?.absences.map((a) => a.id).sort()).toEqual([
      "course",
      "morning",
      "sick",
    ])
  })

  it("leaves out assignees who are there and tasks without dates or assignees", () => {
    expect(
      barAbsences({ ...work, assignees: [anna, ben, carl] }, absences).map(
        (entry) => entry.user.id,
      ),
    ).toEqual(["anna", "ben", "carl"])
    expect(
      barAbsences(
        { ...work, due_date: "2026-10-12", start_date: null },
        absences,
      ).map((entry) => [entry.user.id, entry.whole, entry.partial]),
    ).toEqual([["anna", [], ["2026-10-12"]]])
    expect(
      barAbsences({ ...work, start_date: null, due_date: null }, absences),
    ).toEqual([])
    expect(barAbsences({ ...work, assignees: [] }, absences)).toEqual([])
    expect(barAbsences(work, [])).toEqual([])
  })

  it("shows up on the rows", () => {
    const { rows } = gantt([task("work", work)], { absences })
    expect(rows[0]?.absences.map((entry) => entry.user.id)).toEqual([
      "anna",
      "ben",
    ])
  })

  it("comes to the rows of a chart built without them", () => {
    const { rows } = gantt([task("work", work)])
    expect(rows[0]?.absences).toEqual([])
    expect(
      withAbsences(rows, absences)[0]?.absences.map((entry) => entry.user.id),
    ).toEqual(["anna", "ben"])
    expect(withAbsences(rows, [])).toBe(rows)
  })

  it("hatches a day if anyone is away, all day if anyone is away all day", () => {
    // Anna: partial 12., whole 14.–16.; Ben: whole 13. and 15., partial 16.
    expect(absenceRuns(barAbsences(work, absences))).toEqual([
      { start: "2026-10-12", end: "2026-10-12", partial: true },
      { start: "2026-10-13", end: "2026-10-16", partial: false },
    ])
    const bens = barAbsences({ ...work, assignees: [ben] }, absences)
    expect(absenceRuns(bens)).toEqual([
      { start: "2026-10-13", end: "2026-10-13", partial: false },
      { start: "2026-10-15", end: "2026-10-15", partial: false },
      { start: "2026-10-16", end: "2026-10-16", partial: true },
    ])
    expect(absenceRuns([])).toEqual([])
  })

  describe("warnings", () => {
    const noHolidays = new Set<string>()

    function warnings(
      dates: { start_date: string | null; due_date: string | null },
      away: AbsenceRead[],
      holidays: ReadonlySet<string> = noHolidays,
    ) {
      const assigned = { ...dates, assignees: [anna, ben] }
      return absenceWarnings(assigned, barAbsences(assigned, away), holidays)
    }

    // Mon 2.11. to Fri 13.11.: ten working days.
    const twoWeeks = { start_date: "2026-11-02", due_date: "2026-11-13" }

    it("warns when an assignee is away all day on the due date", () => {
      expect(
        warnings(twoWeeks, [absence("v", anna, "2026-11-13", "2026-11-16")]),
      ).toEqual([{ user: anna, onDue: true, mostDays: false }])
      // Away on the start date only: no warning.
      expect(
        warnings(twoWeeks, [absence("v", anna, "2026-11-02", "2026-11-02")]),
      ).toEqual([])
    })

    it("warns when an assignee is away on more than half the working days", () => {
      // Five of ten: half isn't more than half.
      const week = [absence("v", ben, "2026-11-02", "2026-11-06")]
      expect(warnings(twoWeeks, week)).toEqual([])
      // Six of ten.
      expect(
        warnings(twoWeeks, [absence("v", ben, "2026-11-02", "2026-11-09")]),
      ).toEqual([{ user: ben, onDue: false, mostDays: true }])
      // A holiday leaves nine working days, of which five are more than half.
      expect(warnings(twoWeeks, week, new Set(["2026-11-11"]))).toEqual([
        { user: ben, onDue: false, mostDays: true },
      ])
      // A holiday the assignee is away on doesn't count either.
      expect(warnings(twoWeeks, week, new Set(["2026-11-04"]))).toEqual([])
    })

    it("doesn't count weekends", () => {
      // Thu 5.11. to Tue 10.11.: four working days.
      const overWeekend = { start_date: "2026-11-05", due_date: "2026-11-10" }
      // Fri to Mon: four days away, but only two working days.
      expect(
        warnings(overWeekend, [absence("v", anna, "2026-11-06", "2026-11-09")]),
      ).toEqual([])
      expect(
        warnings(overWeekend, [absence("v", anna, "2026-11-05", "2026-11-09")]),
      ).toEqual([{ user: anna, onDue: false, mostDays: true }])
      // A task over a weekend only has no working days to be away on.
      expect(
        warnings({ start_date: "2026-11-07", due_date: "2026-11-08" }, [
          absence("v", anna, "2026-11-07", "2026-11-07"),
        ]),
      ).toEqual([])
    })

    it("doesn't count partial days", () => {
      const days = ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"]
      const short = { start_date: "2026-11-10", due_date: "2026-11-13" }
      expect(
        warnings(short, [absence("v", anna, "2026-11-10", "2026-11-13", days)]),
      ).toEqual([])
      // Away all day on the due date beats a partial absence on it.
      expect(
        warnings(short, [
          absence("v", anna, "2026-11-10", "2026-11-13", days),
          absence("s", anna, "2026-11-13", "2026-11-13"),
        ]),
      ).toEqual([{ user: anna, onDue: true, mostDays: false }])
    })

    it("names every assignee at risk, and both reasons", () => {
      expect(
        warnings(twoWeeks, [
          absence("v", anna, "2026-11-02", "2026-11-13"),
          absence("s", ben, "2026-11-13", "2026-11-13"),
        ]),
      ).toEqual([
        { user: anna, onDue: true, mostDays: true },
        { user: ben, onDue: true, mostDays: false },
      ])
    })

    it("works on milestones and start markers, not on undated tasks", () => {
      const away = [absence("v", anna, "2026-11-04", "2026-11-04")]
      expect(
        warnings({ start_date: null, due_date: "2026-11-04" }, away),
      ).toEqual([{ user: anna, onDue: true, mostDays: true }])
      expect(
        warnings({ start_date: "2026-11-04", due_date: null }, away),
      ).toEqual([{ user: anna, onDue: false, mostDays: true }])
      expect(warnings({ start_date: null, due_date: null }, away)).toEqual([])
    })
  })
})

describe("over the switch to winter time", () => {
  // Clocks go back on 25.10.2026 in Germany, so that day has 25 hours.
  beforeAll(() => {
    vi.stubEnv("TZ", "Europe/Berlin")
  })
  afterAll(() => {
    vi.unstubAllEnvs()
  })

  it("still counts whole days", () => {
    expect(new Date(2026, 9, 24).getTimezoneOffset()).not.toBe(
      new Date(2026, 9, 26).getTimezoneOffset(),
    )
    expect(daysBetween("2026-10-24", "2026-10-27")).toBe(3)
    expect(daysBetween("2026-10-27", "2026-10-24")).toBe(-3)

    const work = task("work", {
      start_date: "2026-10-22",
      due_date: "2026-10-28",
    })
    const { range, scale, header } = gantt([work])
    expect(range).toEqual({ start: "2026-10-05", end: "2026-11-15", days: 42 })
    expect(scale.x("2026-10-26") - scale.x("2026-10-25")).toBe(18)
    expect(scale.x("2026-10-26")).toBe(21 * 18)
    expect(scale.day(21 * 18)).toBe("2026-10-26")
    expect(scale.day(21 * 18 - 1)).toBe("2026-10-25")

    const days = header.bottom.map((cell) => cell.start)
    expect(days).toHaveLength(42)
    expect(new Set(days).size).toBe(42)
    expect(days.slice(19, 23)).toEqual([
      "2026-10-24",
      "2026-10-25",
      "2026-10-26",
      "2026-10-27",
    ])
    expect(header.bottom.every((cell, index) => cell.x === index * 18)).toBe(
      true,
    )

    expect(moved(work, 3)).toEqual({
      start_date: "2026-10-25",
      due_date: "2026-10-31",
    })
    expect(resized(work, "start", 4)).toMatchObject({
      start_date: "2026-10-26",
    })
  })
})

describe("bars and notes", () => {
  it("fills an in-progress bar by the logged time over the estimate, at most fully", () => {
    expect(barProgress({ estimate_minutes: 600, logged_minutes: 150 })).toBe(
      0.25,
    )
    expect(barProgress({ estimate_minutes: 60, logged_minutes: 90 })).toBe(1)
    expect(barProgress({ estimate_minutes: 60, logged_minutes: 0 })).toBe(0)
    // Nothing to measure against: drawn solid.
    expect(
      barProgress({ estimate_minutes: null, logged_minutes: 90 }),
    ).toBeUndefined()
    expect(
      barProgress({ estimate_minutes: 0, logged_minutes: 90 }),
    ).toBeUndefined()
  })

  it("fills a parent's bar by its finished subtasks", () => {
    expect(subtaskShare({ subtask_count: 3, subtask_done_count: 1 })).toBe(
      1 / 3,
    )
    expect(
      subtaskShare({ subtask_count: 0, subtask_done_count: 0 }),
    ).toBeUndefined()
  })

  it("marks the days an open task is past its due date", () => {
    const due = { due_date: "2026-10-18" }
    expect(
      overdueSpan({ ...due, status: TaskStatus.in_progress }, today),
    ).toEqual({ start: "2026-10-19", end: today, days: 2 })
    expect(
      overdueSpan({ ...due, status: TaskStatus.done }, today),
    ).toBeUndefined()
    expect(
      overdueSpan({ ...due, status: TaskStatus.closed }, today),
    ).toBeUndefined()
    // Due today isn't overdue yet.
    expect(
      overdueSpan({ due_date: today, status: TaskStatus.not_started }, today),
    ).toBeUndefined()
    expect(
      overdueSpan({ due_date: null, status: TaskStatus.not_started }, today),
    ).toBeUndefined()
  })

  it("says what a row's second line needs", () => {
    const blocker = task("blocker", { status: TaskStatus.in_progress })
    const late = task("late", {
      status: TaskStatus.in_progress,
      start_date: "2026-10-14",
      due_date: "2026-10-18",
      blocked_by: blockedBy(blocker),
    })
    const paused = task("paused", { status: TaskStatus.paused })
    const milestone = task("milestone", { due_date: "2026-11-12" })
    const parent = task("parent", {
      subtask_count: 3,
      subtask_done_count: 1,
    })
    const child = subtask("child", parent, {
      status: TaskStatus.done,
      start_date: "2026-10-21",
      due_date: "2026-10-29",
    })
    const rows = gantt([blocker, late, paused, milestone, parent, child]).rows
    const notes = (id: string) => {
      const row = rows.find((shown) => shown.task.id === id)
      if (!row) throw new Error(`no row ${id}`)
      return rowNotes(row, today)
    }

    expect(notes("late")).toEqual({
      dates: ["2026-10-14", "2026-10-18"],
      milestone: false,
      overdueDays: 2,
      blocked: true,
      paused: false,
      subtasks: undefined,
    })
    expect(notes("paused")).toMatchObject({ paused: true })
    expect(notes("milestone")).toMatchObject({
      dates: ["2026-11-12", "2026-11-12"],
      milestone: true,
      overdueDays: 0,
      blocked: false,
    })
    // Its dates come from the subtasks.
    expect(notes("parent")).toMatchObject({
      dates: ["2026-10-21", "2026-10-29"],
      subtasks: { done: 1, total: 3 },
    })
    expect(notes("blocker")).toMatchObject({
      dates: undefined,
      paused: false,
    })
  })
})
