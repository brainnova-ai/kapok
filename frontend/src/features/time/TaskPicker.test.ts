import { describe, expect, it } from "vitest"

import { matchesQuery } from "./TaskPicker"

describe("matchesQuery", () => {
  const text = "Retainer November (14,5h) › Stripe Globex Globex GmbH"

  it("finds a task by any of its words, in any order and case", () => {
    expect(matchesQuery(text, "stripe")).toBe(true)
    expect(matchesQuery(text, "glob STRIPE")).toBe(true)
    expect(matchesQuery(text, "  november  globex ")).toBe(true)
  })

  it("needs every word", () => {
    expect(matchesQuery(text, "globex shop")).toBe(false)
  })
})
