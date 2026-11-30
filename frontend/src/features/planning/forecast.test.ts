import i18n from "i18next"
import { describe, expect, it } from "vitest"

import { finishShort, riskText, shortDate } from "./forecast"
import { weekLabel } from "./planning"

const t = i18n.getFixedT("de")
const now = new Date(2026, 9, 15, 12) // Thursday, KW 42

describe("forecast texts", () => {
  it("names the week, with its year when that isn't this one", () => {
    expect(weekLabel("2026-11-20", t, now)).toBe("KW 47")
    expect(weekLabel("2027-01-14", t, now)).toBe("KW 2/2027")
    // 1 January 2027 is still in 2026's last week.
    expect(weekLabel("2027-01-01", t, now)).toBe("KW 53")
    // Without a now (the planning's columns): just the week.
    expect(weekLabel("2027-01-14", t)).toBe("KW 2")
    expect(shortDate("2026-11-07", now)).toBe("07.11.")
    expect(shortDate("2027-01-07", now)).toBe("07.01.2027")
  })

  it("says when a project would be done, or that it's later than the forecast", () => {
    const until = "2027-10-14"
    expect(finishShort({ finishesOn: "2026-11-20", until }, t, now)).toBe(
      "KW 47",
    )
    expect(finishShort({ finishesOn: null, until }, t, now)).toBe(
      "nach KW 41/2027",
    )
  })

  it("says when a task at risk would be done", () => {
    expect(
      riskText({ finishes_on: "2026-11-07", until: "2027-10-14" }, t, now),
    ).toBe("Wird voraussichtlich nicht bis zur Fälligkeit fertig (ca. 07.11.)")
    expect(riskText({ finishes_on: null, until: "2027-10-14" }, t, now)).toBe(
      "Wird voraussichtlich nicht bis zur Fälligkeit fertig (erst nach dem 14.10.2027)",
    )
  })
})
