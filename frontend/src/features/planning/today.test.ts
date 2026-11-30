import { describe, expect, it } from "vitest"

import type { DayPlanWork } from "@/api/generated/model"

import { todayReason, todaySummary } from "./today"

const NOW = new Date(2026, 9, 14, 10) // Wednesday, 14.10.2026

function work(changes: Partial<DayPlanWork> = {}): DayPlanWork {
  return {
    task_id: "t",
    project_id: "p",
    minutes: 60,
    due_date: "2026-10-20",
    continued: false,
    continues: false,
    flags: [],
    ...changes,
  }
}

describe("todayReason", () => {
  it("names the due date", () => {
    expect(todayReason(work({ due_date: "2026-10-01" }), NOW)).toEqual({
      kind: "overdue",
      due: "2026-10-01",
    })
    expect(todayReason(work({ due_date: "2026-10-14" }), NOW)).toEqual({
      kind: "dueToday",
    })
    expect(todayReason(work({ due_date: "2026-10-15" }), NOW)).toEqual({
      kind: "dueTomorrow",
    })
    expect(todayReason(work(), NOW)).toEqual({
      kind: "dueOn",
      due: "2026-10-20",
    })
  })

  it("marks a repeat that isn't created yet", () => {
    expect(todayReason(work({ flags: ["projected_repeat"] }), NOW)).toEqual({
      kind: "repeat",
    })
  })
})

describe("todaySummary", () => {
  it("adds up the planned work", () => {
    expect(
      todaySummary({
        date: "2026-10-14",
        capacity_minutes: 480,
        appointment_minutes: 60,
        logged_minutes: 90,
        work: [work({ minutes: 200 }), work({ minutes: 130 })],
      }),
    ).toEqual({ planned: 330, appointments: 60, logged: 90 })
  })
})
