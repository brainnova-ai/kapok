import { describe, expect, it } from "vitest"

import { bookingGroups, recentFirst } from "./recentTasks"

const entry = (taskId: string, work_date: string) => ({
  task: { id: taskId, key: taskId, title: taskId },
  work_date,
})

describe("recentFirst", () => {
  it("puts the latest booked tasks first, the rest in their order", () => {
    const tasks = ["a", "b", "c", "d"].map((id) => ({ id }))
    const sorted = recentFirst(tasks, [
      entry("c", "2026-11-02"),
      entry("b", "2026-11-10"),
      entry("c", "2026-11-03"),
    ])
    expect(sorted.map((task) => task.id)).toEqual(["b", "c", "a", "d"])
  })
})

describe("bookingGroups", () => {
  const task = (id: string, project: string) => ({
    id,
    project: { id: project, name: project === "web" ? "Website" : "Globex" },
  })
  const customers: Record<string, string> = { web: "ACME", har: "Globex" }

  it("puts lately booked tasks first, the rest by customer and project", () => {
    const groups = bookingGroups(
      [task("a", "web"), task("b", "har"), task("c", "web")],
      [entry("c", "2026-11-10")],
      {
        recentLabel: "Zuletzt gebucht",
        customerOf: (project) => customers[project] ?? null,
      },
    )
    expect(
      groups.map((group) => [group.value, group.items.map((t) => t.id)]),
    ).toEqual([
      ["Zuletzt gebucht", ["c"]],
      ["ACME · Website", ["a"]],
      // Customer and project alike: named once.
      ["Globex", ["b"]],
    ])
  })
})
