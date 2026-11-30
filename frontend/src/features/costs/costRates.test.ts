import { describe, expect, it } from "vitest"

import type { CostRateRead, UserRead } from "@/api/generated/model"

import { activeFirst, currentRate, ratesOf } from "./costRates"

const rate = (id: string, userId: string, validFrom: string): CostRateRead => ({
  id,
  user: { id: userId, name: userId, avatar_url: null },
  valid_from: validFrom,
  hourly_cost_cents: 5000,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
})

describe("cost rates", () => {
  const rates = [
    rate("old", "u1", "2026-01-01"),
    rate("new", "u1", "2026-09-15"),
    rate("later", "u1", "2026-12-01"),
    rate("other", "u2", "2026-01-01"),
  ]

  it("finds the version in force on a day", () => {
    expect(currentRate(rates, "u1", "2026-09-14")?.id).toBe("old")
    expect(currentRate(rates, "u1", "2026-10-13")?.id).toBe("new")
    expect(currentRate(rates, "u1", "2025-12-31")).toBeUndefined()
    expect(currentRate(rates, "u3", "2026-10-13")).toBeUndefined()
  })

  it("lists someone's versions newest first", () => {
    expect(ratesOf(rates, "u1").map((r) => r.id)).toEqual([
      "later",
      "new",
      "old",
    ])
  })

  it("lists people who have left after the others", () => {
    const user = (name: string, active: boolean) =>
      ({ id: name, name, active }) as UserRead
    const team = [
      user("Anna", true),
      user("Ben", false),
      user("Cem", true),
      user("Dana", false),
    ]

    expect(activeFirst(team).map((u) => u.name)).toEqual([
      "Anna",
      "Cem",
      "Ben",
      "Dana",
    ])
  })
})
