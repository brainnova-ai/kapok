import { describe, expect, it } from "vitest"

import type { ProjectEstimate } from "@/api/generated/model"

import { type EstimateRow, estimateRows, placeLabels } from "./estimateRows"

const project = (
  name: string,
  estimate: number,
  logged: number,
): ProjectEstimate => ({
  project: { id: name, key: name, name, color: "teal", is_template: false },
  customer: { id: "c", name: "ACME" },
  estimate_minutes: estimate,
  non_billable_estimate_minutes: 0,
  logged_minutes: logged,
})

describe("estimateRows", () => {
  it("splits logged time into logged, open and over", () => {
    expect(
      estimateRows([project("Under", 600, 450), project("Over", 300, 420)]),
    ).toEqual([
      {
        name: "Under",
        estimate: 600,
        logged: 450,
        over: 0,
        open: 150,
        end: 600,
      },
      {
        name: "Over",
        estimate: 300,
        logged: 300,
        over: 120,
        open: 0,
        end: 420,
      },
    ])
  })
})

describe("placeLabels", () => {
  // 1 px per minute, 10 px per character; labels like "90" (2 chars = 20 px).
  const bar = { start: 0, pxPerMinute: 1 }
  const width = (text: string) => text.length * 10
  const format = (minutes: number) => String(minutes)
  const row = (logged: number, estimate: number): EstimateRow => {
    const [first] = estimateRows([
      {
        project: {
          id: "p",
          key: "P",
          name: "P",
          color: "teal",
          is_template: false,
        },
        customer: { id: "c", name: "ACME" },
        estimate_minutes: estimate,
        non_billable_estimate_minutes: 0,
        logged_minutes: logged,
      },
    ])
    if (!first) throw new Error("no row")
    return first
  }

  it("puts both numbers inside when they fit", () => {
    expect(placeLabels(row(90, 600), bar, width, format)).toEqual([
      { text: "90", x: 84, anchor: "end", tone: "onLogged" },
      { text: "600", x: 594, anchor: "end", tone: "onOpen" },
    ])
  })

  it("moves the logged time after the teal when it is too narrow", () => {
    expect(placeLabels(row(20, 600), bar, width, format)[0]).toEqual({
      text: "20",
      x: 26,
      anchor: "start",
      tone: "onOpen",
    })
  })

  it("puts what doesn't fit right of the bar", () => {
    expect(placeLabels(row(10, 40), bar, width, format)).toEqual([
      { text: "10 / 40", x: 46, anchor: "start", tone: "outside" },
    ])
  })

  it("labels the end of the red part when over the estimate", () => {
    expect(placeLabels(row(700, 600), bar, width, format)).toEqual([
      { text: "600", x: 594, anchor: "end", tone: "onLogged" },
      { text: "700", x: 694, anchor: "end", tone: "onOver" },
    ])
  })
})
