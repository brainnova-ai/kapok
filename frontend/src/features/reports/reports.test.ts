import { describe, expect, it } from "vitest"

import type { TimeEntryRead } from "@/api/generated/model"

import { BOM, entryAmountCents, timeEntriesCsv } from "./csv"
import {
  billingMonth,
  presetRange,
  reportRange,
  singleMonth,
  toReportParams,
} from "./reportFilters"

const now = new Date(2026, 8, 26) // Saturday, 26 Sep 2026

describe("report ranges", () => {
  it("knows when a range is exactly one month", () => {
    expect(singleMonth({ from: "2026-02-01", to: "2026-02-28" })).toBe(
      "2026-02-01",
    )
    expect(singleMonth({ from: "2028-02-01", to: "2028-02-28" })).toBeNull() // leap year
    expect(singleMonth({ from: "2026-09-02", to: "2026-09-30" })).toBeNull()
    expect(singleMonth({ from: "2026-09-01", to: "2026-10-31" })).toBeNull()
  })

  it.each([
    ["this_week", "2026-09-21", "2026-09-27"],
    ["last_week", "2026-09-14", "2026-09-20"],
    ["this_month", "2026-09-01", "2026-09-30"],
    ["last_month", "2026-08-01", "2026-08-31"],
    ["this_year", "2026-01-01", "2026-12-31"],
  ] as const)("%s is %s to %s", (preset, from, to) => {
    expect(presetRange(preset, now)).toEqual({ from, to })
  })

  it("crosses the year for last month in January", () => {
    expect(presetRange("last_month", new Date(2027, 0, 10))).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    })
  })

  it("defaults to this month and repairs custom ranges", () => {
    expect(reportRange({}, now)).toEqual({
      from: "2026-09-01",
      to: "2026-09-30",
    })
    expect(
      reportRange(
        { range: "custom", from: "2026-09-10", to: "2026-09-05" },
        now,
      ),
    ).toEqual({ from: "2026-09-05", to: "2026-09-10" })
    expect(reportRange({ range: "custom", from: "2026-09-10" }, now)).toEqual({
      from: "2026-09-10",
      to: "2026-09-30",
    })
  })

  it("adds only the filters that are set", () => {
    expect(toReportParams({ range: "last_month", user: "u1" }, now)).toEqual({
      date_from: "2026-08-01",
      date_to: "2026-08-31",
      user_id: ["u1"],
    })
  })
})

describe("billingMonth", () => {
  const lastMonth = { range: "last_month" } as const

  it("offers locking and unlocking for a whole, finished month", () => {
    expect(billingMonth(lastMonth, now)).toEqual({
      month: "2026-08-01",
      lockBlocker: null,
      unlockBlocker: null,
    })
    // A customer filter still shows that customer's whole month.
    expect(billingMonth({ ...lastMonth, customer: "c1" }, now)).toEqual({
      month: "2026-08-01",
      lockBlocker: null,
      unlockBlocker: null,
    })
  })

  it("needs a range of exactly one month", () => {
    expect(billingMonth({ range: "last_week" }, now)).toBeNull()
    expect(
      billingMonth(
        { range: "custom", from: "2026-08-01", to: "2026-08-30" },
        now,
      ),
    ).toBeNull()
    expect(
      billingMonth(
        { range: "custom", from: "2026-07-01", to: "2026-07-31" },
        now,
      )?.month,
    ).toBe("2026-07-01")
  })

  it.each([
    ["project", { project: "p1" }],
    ["person", { user: "u1" }],
  ] as const)(
    "doesn't lock or unlock while a %s filter hides time",
    (_, filter) => {
      expect(billingMonth({ ...lastMonth, ...filter }, now)).toEqual({
        month: "2026-08-01",
        lockBlocker: "filtered",
        unlockBlocker: "filtered",
      })
    },
  )

  it("doesn't lock the current or a future month, but may unlock it", () => {
    // The default range is this month: on 26 Sep, September isn't over.
    expect(billingMonth({}, now)).toEqual({
      month: "2026-09-01",
      lockBlocker: "month_not_over",
      unlockBlocker: null,
    })
    expect(
      billingMonth(
        { range: "custom", from: "2026-10-01", to: "2026-10-31" },
        now,
      )?.lockBlocker,
    ).toBe("month_not_over")
    // Still not over on its last day, over from the 1st of the next month on.
    expect(billingMonth({}, new Date(2026, 8, 30, 23, 59))?.lockBlocker).toBe(
      "month_not_over",
    )
    expect(billingMonth(lastMonth, new Date(2026, 9, 1, 0, 1))).toEqual({
      month: "2026-09-01",
      lockBlocker: null,
      unlockBlocker: null,
    })
  })

  it("names the unfinished month before the filters", () => {
    expect(billingMonth({ user: "u1" }, now)?.lockBlocker).toBe(
      "month_not_over",
    )
  })
})

function entry(overrides: Partial<TimeEntryRead>): TimeEntryRead {
  return {
    work_date: "2026-09-21",
    user: { id: "u", name: "Anna", avatar_url: null },
    customer: { id: "c", name: "ACME" },
    project: { id: "p", key: "WEB", name: "Website" },
    task: { id: "t", key: "WEB-1", title: "Build" },
    note: "",
    duration_minutes: 90,
    billable: true,
    hourly_rate_cents: 9550,
    ...overrides,
  } as TimeEntryRead
}

const labels = {
  headers: {
    date: "Datum",
    person: "Person",
    customer: "Kunde",
    project: "Projekt",
    task: "Aufgabe",
    title: "Titel",
    note: "Notiz",
    hours: "Stunden",
    billable: "Abrechenbar",
    rate: "Satz",
    amount: "Betrag",
  },
  yes: "Ja",
  no: "Nein",
}

describe("CSV export", () => {
  it("computes amounts from the saved rate", () => {
    expect(entryAmountCents(entry({}))).toBe(14325)
    // 50 min bill as 0,83 h: 0,83 × 95,50 € = 79,265 € (not 79,58 € for the minutes).
    expect(entryAmountCents(entry({ duration_minutes: 50 }))).toBe(7927)
    expect(entryAmountCents(entry({ billable: false }))).toBe(0)
    expect(entryAmountCents(entry({ hourly_rate_cents: null }))).toBe(0)
  })

  it("writes German Excel CSV, oldest first, without running timers", () => {
    const csv = timeEntriesCsv(
      [
        entry({ work_date: "2026-09-22", note: 'Call; "Kickoff"' }),
        entry({
          billable: false,
          hourly_rate_cents: null,
          duration_minutes: 20,
        }),
        entry({ duration_minutes: null }),
      ],
      labels,
    )
    const lines = csv.split("\r\n")

    expect(csv.startsWith(BOM)).toBe(true)
    expect(lines).toHaveLength(4) // header, two entries, trailing newline
    expect(lines[0]).toBe(
      `${BOM}Datum;Person;Kunde;Projekt;Aufgabe;Titel;Notiz;Stunden;Abrechenbar;Satz;Betrag`,
    )
    expect(lines[1]).toBe(
      "21.09.2026;Anna;ACME;Website;WEB-1;Build;;0,33;Nein;;",
    )
    expect(lines[2]).toBe(
      '22.09.2026;Anna;ACME;Website;WEB-1;Build;"Call; ""Kickoff""";1,50;Ja;95,50;143,25',
    )
  })

  it("leaves out the rate and amount for the customer", () => {
    const csv = timeEntriesCsv([entry({})], labels, { withAmounts: false })
    const lines = csv.split("\r\n")

    expect(lines[0]).toBe(
      `${BOM}Datum;Person;Kunde;Projekt;Aufgabe;Titel;Notiz;Stunden;Abrechenbar`,
    )
    expect(lines[1]).toBe("21.09.2026;Anna;ACME;Website;WEB-1;Build;;1,50;Ja")
  })
})
