import { describe, expect, it } from "vitest"

import { hasCosts, margin, marginGaps, marginTone } from "./margin"

describe("margin", () => {
  it("is revenue minus cost, also as a share of the revenue", () => {
    expect(margin({ billable_value_cents: 45000, cost_cents: 19000 })).toEqual({
      cents: 26000,
      ratio: 26000 / 45000,
    })
  })

  it("can be negative, and has no share without revenue", () => {
    expect(margin({ billable_value_cents: 0, cost_cents: 3000 })).toEqual({
      cents: -3000,
      ratio: null,
    })
  })

  it("is unknown without costs (members)", () => {
    expect(margin({ billable_value_cents: 45000, cost_cents: null })).toBeNull()
    expect(margin({ billable_value_cents: 45000 })).toBeNull()
  })
})

describe("hasCosts", () => {
  it("is true only when the figures include costs (admins)", () => {
    expect(hasCosts({ cost_cents: 0 })).toBe(true)
    expect(hasCosts({ cost_cents: null })).toBe(false)
    expect(hasCosts({})).toBe(false)
  })
})

describe("marginTone", () => {
  it("is red for a loss only", () => {
    expect(marginTone({ cents: -1, ratio: null })).toBe("text-destructive")
    expect(marginTone({ cents: 0, ratio: 0 })).toBeUndefined()
    expect(marginTone({ cents: 26000, ratio: 0.58 })).toBeUndefined()
    expect(marginTone(null)).toBeUndefined()
  })
})

describe("marginGaps", () => {
  const complete = {
    cost_cents: 19000,
    uncosted_minutes: 0,
    unrated_billable_minutes: 0,
  }

  it("is null for a complete margin", () => {
    expect(marginGaps(complete)).toBeNull()
  })

  it("lists hours without an internal rate and billable hours without a rate", () => {
    expect(marginGaps({ ...complete, uncosted_minutes: 90 })).toEqual({
      uncostedMinutes: 90,
      unratedMinutes: 0,
    })
    expect(marginGaps({ ...complete, unrated_billable_minutes: 45 })).toEqual({
      uncostedMinutes: 0,
      unratedMinutes: 45,
    })
  })

  it("is null without costs (members), however many hours lack a rate", () => {
    expect(
      marginGaps({
        ...complete,
        cost_cents: null,
        unrated_billable_minutes: 45,
      }),
    ).toBeNull()
  })
})
