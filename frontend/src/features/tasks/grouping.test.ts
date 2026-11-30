import { describe, expect, it } from "vitest"

import type { TaskRead } from "@/api/generated/model"

import { dueGroup, inMyWorkOrder, myWorkGroup } from "./grouping"
import { positionBetween } from "./TaskBoard"
import { groupOpenByDefault, listGroups } from "./TaskList"

// Saturday, 26 Sep 2026; the week ends on Sunday the 27th.
const now = new Date(2026, 8, 26, 10)
const task = (fields: Partial<TaskRead>) =>
  ({
    due_date: null,
    position: 1,
    ...fields,
  }) as TaskRead

describe("dueGroup", () => {
  it.each([
    [null, "none"],
    ["2026-09-25", "overdue"],
    ["2026-09-26", "today"],
    ["2026-09-27", "week"],
    ["2026-09-28", "later"],
  ] as const)("puts %s under %s", (due, group) => {
    expect(dueGroup(task({ due_date: due }), now)).toBe(group)
  })
})

describe("myWorkGroup", () => {
  it("puts paused tasks last, overdue or not", () => {
    expect(
      myWorkGroup(task({ status: "paused", due_date: "2026-09-25" }), now),
    ).toBe("paused")
    expect(myWorkGroup(task({ due_date: "2026-09-25" }), now)).toBe("overdue")
    expect(myWorkGroup(task({ due_date: "2026-09-26" }), now)).toBe("today")
  })
})

describe("inMyWorkOrder", () => {
  it("sorts by group, then by due date and position", () => {
    const tasks = [
      task({ id: "none", due_date: null }),
      task({ id: "paused", due_date: "2026-09-20", status: "paused" }),
      task({ id: "later", due_date: "2026-10-05" }),
      task({ id: "today-2", due_date: "2026-09-26", position: 2 }),
      task({ id: "today-1", due_date: "2026-09-26", position: 1 }),
      task({ id: "overdue", due_date: "2026-09-24" }),
    ]
    expect(inMyWorkOrder(tasks, now).map((t) => t.id)).toEqual([
      "overdue",
      "today-1",
      "today-2",
      "later",
      "none",
      "paused",
    ])
  })
})

describe("positionBetween", () => {
  it("takes the midpoint between neighbours, or steps past a single one", () => {
    expect(
      positionBetween(task({ position: 1 }), task({ position: 2 }), 9),
    ).toBe(1.5)
    expect(positionBetween(task({ position: 3 }), undefined, 9)).toBe(4)
    expect(positionBetween(undefined, task({ position: 3 }), 9)).toBe(2)
    expect(positionBetween(undefined, undefined, 9)).toBe(9)
  })
})

describe("groupOpenByDefault", () => {
  it("opens the open statuses and collapses finished ones", () => {
    expect(
      listGroups.map((status) => groupOpenByDefault(status, false)),
    ).toEqual([true, true, true, false, false])
  })

  it("opens every group while a status filter is active", () => {
    expect(listGroups.every((status) => groupOpenByDefault(status, true))).toBe(
      true,
    )
  })
})
