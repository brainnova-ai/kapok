import { describe, expect, it } from "vitest"

import { hasActiveFilters, taskFilterSearch, toListParams } from "./filters"

// Saturday, 26 Sep 2026
const now = new Date(2026, 8, 26, 10)

describe("task filters", () => {
  it("drops invalid values from the URL", () => {
    expect(
      taskFilterSearch.parse({
        status: "nonsense",
        due: "someday",
        assignee: "me",
      }),
    ).toEqual({ assignee: "me", status: undefined, due: undefined })
    // Only "me" or a user id, as a favorite can save them.
    expect(taskFilterSearch.parse({ assignee: "abc" }).assignee).toBeUndefined()
    const id = "0199a0b2-7c3e-7d4f-8a1b-2c3d4e5f6a7b"
    expect(taskFilterSearch.parse({ assignee: id }).assignee).toBe(id)
  })

  it("only keeps blocked tasks when asked to", () => {
    expect(taskFilterSearch.parse({ blocked: true }).blocked).toBe(true)
    expect(taskFilterSearch.parse({ blocked: 1 }).blocked).toBeUndefined()
    expect(toListParams({ blocked: true }, { now })).toEqual({ blocked: true })
    expect(hasActiveFilters({ blocked: true })).toBe(true)
  })

  it("filters by customer and project, and new for me only with an assignee", () => {
    const customer = "0199a0b2-7c3e-7d4f-8a1b-2c3d4e5f6a7b"
    const project = "0199a0b2-7c3e-7d4f-8a1b-2c3d4e5f6a7c"
    expect(toListParams({ customer, project, recent: true }, { now })).toEqual({
      customer_id: customer,
      project_id: project,
    })
    expect(
      toListParams({ assignee: "me", recent: true }, { meId: "u1", now }),
    ).toEqual({ assignee_id: ["u1"], assigned_since: "2026-09-19" })
    expect(hasActiveFilters({ recent: true })).toBe(true)
    expect(taskFilterSearch.parse({ customer: "x" }).customer).toBeUndefined()
  })

  it("resolves 'me' and single statuses", () => {
    expect(
      toListParams({ assignee: "me", status: "done" }, { meId: "u1", now }),
    ).toEqual({ assignee_id: ["u1"], status: ["done"] })
  })

  it("uses the page's default status", () => {
    expect(toListParams({}, { defaultStatus: "open", now })).toEqual({
      status: ["not_started", "in_progress", "paused"],
    })
    expect(
      toListParams({ status: "all" }, { defaultStatus: "open", now }),
    ).toEqual({})
  })

  it("maps due filters to date ranges (weeks start on Monday)", () => {
    expect(toListParams({ due: "today" }, { now })).toEqual({
      due_from: "2026-09-26",
      due_to: "2026-09-26",
    })
    expect(toListParams({ due: "week" }, { now })).toEqual({
      due_from: "2026-09-21",
      due_to: "2026-09-27",
    })
  })

  it("only counts open tasks as overdue unless a status is picked", () => {
    expect(toListParams({ due: "overdue" }, { now })).toEqual({
      due_to: "2026-09-25",
      status: ["not_started", "in_progress", "paused"],
    })
    expect(toListParams({ due: "overdue", status: "done" }, { now })).toEqual({
      due_to: "2026-09-25",
      status: ["done"],
    })
  })
})
