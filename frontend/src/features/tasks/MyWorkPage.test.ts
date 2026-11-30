import { describe, expect, it } from "vitest"

import type { TaskRead } from "@/api/generated/model"

import { projectGroups, urgencyGroup } from "./grouping"
import { keepFamiliesTogether, sortMyWork } from "./MyWorkPage"

const task = (title: string, fields: Partial<TaskRead> = {}) =>
  ({
    title,
    status: "not_started",
    due_date: null,
    position: 1,
    project: { id: "web", key: "WEB", name: "Website" },
    ...fields,
  }) as TaskRead

describe("sortMyWork", () => {
  it("puts the nearest due date first, in progress before not started", () => {
    const tasks = [
      task("Later", { due_date: "2026-11-20" }),
      task("No date"),
      task("Soon, not started", { due_date: "2026-11-14" }),
      task("Soon, in progress", {
        due_date: "2026-11-14",
        status: "in_progress",
      }),
    ]
    expect(
      sortMyWork(tasks, { key: "due", direction: "asc" }).map((t) => t.title),
    ).toEqual(["Soon, in progress", "Soon, not started", "Later", "No date"])
  })

  it("sorts by status with what's being worked on first", () => {
    const tasks = [task("A"), task("B", { status: "in_progress" })]
    expect(
      sortMyWork(tasks, { key: "status", direction: "asc" }).map(
        (t) => t.title,
      ),
    ).toEqual(["B", "A"])
  })
})

describe("projectGroups", () => {
  it("groups by customer and project, alphabetically", () => {
    const shop = { id: "shop", key: "SHOP", name: "Shop" }
    const intern = { id: "int", key: "INT", name: "Intern" }
    const groups = projectGroups(
      [
        task("1"),
        task("2", { project: shop } as Partial<TaskRead>),
        task("3", { project: intern } as Partial<TaskRead>),
        task("4"),
      ],
      (id) => ({ web: "ACME", shop: "ACME", int: "Northwind" })[id] ?? null,
    )
    expect(groups.map((g) => [g.label, g.tasks.map((t) => t.title)])).toEqual([
      ["ACME › Shop", ["2"]],
      ["ACME › Website", ["1", "4"]],
      ["Northwind › Intern", ["3"]],
    ])
  })
})

describe("urgencyGroup", () => {
  // Friday, 13 Nov 2026; the week ends on Sunday the 15th.
  const now = new Date(2026, 10, 13, 10)
  const group = (fields: Partial<TaskRead>, isNew = false) =>
    urgencyGroup(task("T", fields), isNew, now)

  it("puts what's due this week first, overdue included", () => {
    expect(group({ due_date: "2026-11-01" }, true)).toBe("soon")
    expect(group({ due_date: "2026-11-15", status: "in_progress" })).toBe(
      "soon",
    )
  })

  it("then what's new for you, what you work on and what hasn't started", () => {
    expect(group({ due_date: "2026-11-16" }, true)).toBe("new")
    expect(group({ status: "in_progress" })).toBe("inProgress")
    expect(group({ due_date: "2026-12-01" })).toBe("notStarted")
  })

  it("keeps paused and finished ones apart", () => {
    expect(group({ status: "paused", due_date: "2026-11-01" })).toBe("paused")
    expect(group({ status: "done", due_date: "2026-11-01" })).toBe("finished")
  })
})

describe("keepFamiliesTogether", () => {
  it("puts a parent's subtasks one below the other, where the first stands", () => {
    const ongoing = { id: "p1", key: "INI-46", title: "Tasks ongoing" }
    const other = { id: "p2", key: "INI-10", title: "Tasks Initech" }
    const tasks = [
      task("A", { id: "a", parent: ongoing } as Partial<TaskRead>),
      task("B", { id: "b", parent: other } as Partial<TaskRead>),
      task("C", { id: "c", parent: ongoing } as Partial<TaskRead>),
      task("Ongoing itself", { id: "p1", parent: null } as Partial<TaskRead>),
      task("D", { id: "d", parent: other } as Partial<TaskRead>),
    ]
    expect(keepFamiliesTogether(tasks).map((t) => t.title)).toEqual([
      "A",
      "C",
      "Ongoing itself",
      "B",
      "D",
    ])
  })
})
