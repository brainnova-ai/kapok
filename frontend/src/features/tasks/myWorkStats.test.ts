import { describe, expect, it } from "vitest"

import type { TaskRead, TimeEntryRead } from "@/api/generated/model"

import { dueSummary, loggedMinutes } from "./myWorkStats"

// Saturday, 26 Sep 2026.
const now = new Date(2026, 8, 26, 10)
const task = (fields: Partial<TaskRead>) =>
  ({
    status: "not_started",
    due_date: null,
    position: 1,
    ...fields,
  }) as TaskRead

describe("dueSummary", () => {
  it("counts overdue tasks and finds the oldest and the next due", () => {
    const next = task({ due_date: "2026-09-26", position: 1 })
    const summary = dueSummary(
      [
        task({ due_date: "2026-09-24" }),
        task({ due_date: "2026-09-18" }),
        task({ due_date: "2026-09-30" }),
        task({ due_date: "2026-09-26", position: 2 }),
        next,
        task({ due_date: null }),
      ],
      now,
    )
    expect(summary).toEqual({
      overdue: 2,
      oldestOverdue: "2026-09-18",
      next,
    })
  })

  it("leaves out finished and paused tasks", () => {
    const summary = dueSummary(
      [
        task({ due_date: "2026-09-20", status: "done" }),
        task({ due_date: "2026-09-20", status: "paused" }),
        task({ due_date: "2026-09-28", status: "paused" }),
      ],
      now,
    )
    expect(summary).toEqual({ overdue: 0, oldestOverdue: null, next: null })
  })
})

describe("loggedMinutes", () => {
  it("adds up stopped entries, billable separately", () => {
    const entry = (fields: Partial<TimeEntryRead>) =>
      ({ duration_minutes: 30, billable: true, ...fields }) as TimeEntryRead
    expect(
      loggedMinutes([
        entry({ duration_minutes: 90 }),
        entry({ billable: false, duration_minutes: 45 }),
        entry({ duration_minutes: null, running: true }),
      ]),
    ).toEqual({ total: 135, billable: 90 })
  })
})
