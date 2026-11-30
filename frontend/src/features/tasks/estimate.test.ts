import { describe, expect, it } from "vitest"

import {
  checkEstimate,
  ESTIMATE_MAX,
  parentEstimateLeft,
  parseEstimate,
} from "./estimate"

describe("parseEstimate", () => {
  it.each([
    ["4", 240],
    ["1:30", 90],
    ["1,5", 90],
    ["8 h", 480],
    ["45m", 45],
    ["120", 7200],
    ["0", 0],
  ])("parses %j as %i minutes", (input, minutes) => {
    expect(parseEstimate(input)).toEqual({ minutes })
  })

  it("clears the estimate when empty", () => {
    expect(parseEstimate("  ")).toEqual({ minutes: null })
  })

  it("rejects text, negative and too large values", () => {
    expect(parseEstimate("zwei")).toEqual({ error: "invalid" })
    expect(parseEstimate("-1")).toEqual({ error: "invalid" })
    expect(parseEstimate(`${ESTIMATE_MAX + 1}m`)).toEqual({ error: "tooLarge" })
  })
})

const parent = {
  parent: null,
  project: { is_template: false },
  estimate_minutes: 600,
  subtask_estimate_minutes: 360,
}
const subtask = {
  parent: { id: "p" },
  project: { is_template: false },
  estimate_minutes: 120,
  subtask_estimate_minutes: 0,
}

describe("parentEstimateLeft", () => {
  it("is what the other subtasks leave of the parent's estimate", () => {
    expect(parentEstimateLeft(parent)).toBe(240)
    expect(parentEstimateLeft(parent, subtask)).toBe(360)
    expect(parentEstimateLeft({ ...parent, estimate_minutes: null })).toBe(null)
  })
})

describe("checkEstimate", () => {
  it("asks before changing a top-level task's estimate", () => {
    expect(checkEstimate(parent, "8")).toEqual({
      minutes: 480,
      changed: true,
      confirm: true,
    })
    expect(checkEstimate(parent, "")).toEqual({
      minutes: null,
      changed: true,
      confirm: true,
    })
    expect(checkEstimate(parent, "10")).toEqual({
      minutes: 600,
      changed: false,
      confirm: false,
    })
  })

  it("doesn't ask for a first estimate, a subtask's or one in a template", () => {
    const fresh = { ...parent, estimate_minutes: null }
    expect(checkEstimate(fresh, "8")).toMatchObject({ confirm: false })
    expect(checkEstimate(subtask, "1")).toMatchObject({ confirm: false })
    const template = { ...parent, project: { is_template: true } }
    expect(checkEstimate(template, "8")).toMatchObject({
      changed: true,
      confirm: false,
    })
  })

  it("keeps a parent's estimate at least at its subtasks'", () => {
    expect(checkEstimate(parent, "5:59")).toEqual({ error: "belowSubtasks" })
    expect(checkEstimate(parent, "6")).toMatchObject({ minutes: 360 })
  })

  it("keeps the subtasks within the parent's estimate", () => {
    expect(checkEstimate(subtask, "6", parent)).toMatchObject({ minutes: 360 })
    expect(checkEstimate(subtask, "6:01", parent)).toEqual({
      error: "overParent",
    })
    const open = { ...parent, estimate_minutes: null }
    expect(checkEstimate(subtask, "100", open)).toMatchObject({ minutes: 6000 })
  })

  it("lets a family that is already over come down step by step", () => {
    const over = { ...parent, estimate_minutes: 300 }
    expect(checkEstimate(over, "5:30")).toMatchObject({ minutes: 330 })
    expect(checkEstimate(over, "4:59")).toEqual({ error: "belowSubtasks" })
    expect(checkEstimate(subtask, "1:30", over)).toMatchObject({ minutes: 90 })
    expect(checkEstimate(subtask, "2:01", over)).toEqual({
      error: "overParent",
    })
  })

  it("passes on parse errors", () => {
    expect(checkEstimate(parent, "zwei")).toEqual({ error: "invalid" })
  })
})
