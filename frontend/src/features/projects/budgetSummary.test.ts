import i18n from "i18next"
import { describe, expect, it } from "vitest"

import type { ProjectRead } from "@/api/generated/model"

import { budgetPercent, budgetSummary } from "./budgetSummary"

const t = i18n.getFixedT("de")
const now = new Date(2026, 9, 15, 12)
const BUDGET = 3000 // 50:00 h

function project(overrides: Partial<ProjectRead>): ProjectRead {
  return {
    budget_minutes: BUDGET,
    budget_period: "total",
    budget_month: null,
    budget_used_minutes: 720,
    budget_runs_out_on: null,
    budget_forecast_minutes: null,
    ...overrides,
  } as ProjectRead
}

const summary = (p: ProjectRead) => budgetSummary(p, BUDGET, t, now)

describe("budgetSummary", () => {
  it("says what's left, plainly while all is well", () => {
    expect(summary(project({}))).toEqual({
      level: "ok",
      text: "noch 38:00 h",
    })
  })

  it("warns from 80 % used", () => {
    expect(summary(project({ budget_used_minutes: 2500 }))).toEqual({
      level: "warn",
      text: "noch 8:20 h",
    })
  })

  it("adds when the pace uses it up soon", () => {
    expect(summary(project({ budget_runs_out_on: "2026-10-24" }))).toEqual({
      level: "warn",
      text: "noch 38:00 h, reicht bis ca. 24.10.",
    })
    // Further off, it isn't worth a mention.
    expect(summary(project({ budget_runs_out_on: "2026-12-24" })).level).toBe(
      "ok",
    )
  })

  it("names the month of a monthly budget and its forecast", () => {
    const monthly = {
      budget_period: "monthly",
      budget_month: "2026-10-01",
    } as const
    expect(
      summary(project({ ...monthly, budget_forecast_minutes: 3120 })),
    ).toEqual({
      level: "warn",
      text: "noch 38:00 h im Oktober, voraussichtlich 52:00 h",
    })
    expect(summary(project({ ...monthly, budget_used_minutes: 3060 }))).toEqual(
      { level: "over", text: "im Oktober um 1:00 h überschritten" },
    )
  })

  it("says by how much it's over, before anything else", () => {
    expect(
      summary(
        project({
          budget_used_minutes: 6095,
          budget_runs_out_on: "2026-10-01",
        }),
      ),
    ).toEqual({ level: "over", text: "um 51:35 h überschritten" })
  })
})

describe("budgetPercent", () => {
  it("never contradicts what's left or how much over", () => {
    // 0:05 h left never reads as 100 %, nor a minute over.
    expect(budgetPercent(2995, BUDGET)).toBe(99)
    expect(budgetPercent(3000, BUDGET)).toBe(100)
    expect(budgetPercent(3001, BUDGET)).toBe(101)
    // Otherwise plainly rounded.
    expect(budgetPercent(720, BUDGET)).toBe(24)
    expect(budgetPercent(6095, BUDGET)).toBe(203)
    expect(budgetPercent(0, 0)).toBe(100)
  })
})
