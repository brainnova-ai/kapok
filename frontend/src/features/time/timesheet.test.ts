import { describe, expect, it } from "vitest"

import type { DayCapacity, TimeEntryRead } from "@/api/generated/model"
import { isoWeek, weekDays } from "@/lib/dates"
import { formatDayMonth, formatWeekday } from "@/lib/format"

import { buildTimesheet, chartSeries, dayOff, isFreeDay } from "./timesheet"

function entry(
  projectName: string,
  day: string,
  minutes: number | null,
): TimeEntryRead {
  return {
    project: { id: projectName, key: projectName, name: projectName },
    work_date: day,
    duration_minutes: minutes,
  } as TimeEntryRead
}

describe("weeks", () => {
  it("lists Monday to Sunday of any day's week", () => {
    const days = weekDays("2026-09-24")
    expect(days[0]).toBe("2026-09-21")
    expect(days[6]).toBe("2026-09-27")
    expect(weekDays("2026-09-27")[0]).toBe("2026-09-21") // Sunday
    expect(isoWeek("2026-09-21")).toBe(39)
  })

  it("labels days in German", () => {
    expect(formatWeekday("2026-09-21")).toBe("Mo")
    expect(formatDayMonth("2026-09-21")).toBe("21.09.")
  })
})

describe("buildTimesheet", () => {
  const days = weekDays("2026-09-21")

  it("sums per project and day, skipping running and out-of-week entries", () => {
    const sheet = buildTimesheet(
      [
        entry("Intern", "2026-09-21", 30),
        entry("Website", "2026-09-21", 60),
        entry("Website", "2026-09-21", 15),
        entry("Website", "2026-09-23", 45),
        entry("Website", "2026-09-23", null), // running
        entry("Website", "2026-09-28", 99), // next week
      ],
      days,
    )

    expect(sheet.projects.map((row) => row.project.name)).toEqual([
      "Website",
      "Intern",
    ])
    expect(sheet.projects[0]?.days).toEqual([75, 0, 45, 0, 0, 0, 0])
    expect(sheet.projects[0]?.total).toBe(120)
    expect(sheet.dayTotals).toEqual([105, 0, 45, 0, 0, 0, 0])
    expect(sheet.total).toBe(150)
  })

  it("orders projects by hours, then by name", () => {
    const sheet = buildTimesheet(
      [
        entry("B", "2026-09-21", 60),
        entry("A", "2026-09-22", 60),
        entry("C", "2026-09-22", 90),
      ],
      days,
    )
    expect(sheet.projects.map((row) => row.project.name)).toEqual([
      "C",
      "A",
      "B",
    ])
  })
})

describe("chartSeries", () => {
  const days = weekDays("2026-09-21")
  const sheet = (names: string[]) =>
    buildTimesheet(
      names.map((name, index) => entry(name, "2026-09-21", 100 - index)),
      days,
    ).projects

  it("gives each project its own series while the colors last", () => {
    const series = chartSeries(sheet(["A", "B", "C"]), 4)
    expect(series.map((row) => row.key)).toEqual(["p1", "p2", "p3"])
  })

  it("folds the rest into one series", () => {
    const series = chartSeries(sheet(["A", "B", "C", "D", "E", "F"]), 4)
    expect(series.map((row) => row.key)).toEqual([
      "p1",
      "p2",
      "p3",
      "p4",
      "other",
    ])
    expect(series[4]?.project).toBeNull()
    expect(series[4]?.total).toBe(96 + 95)
    expect(series[4]?.days[0]).toBe(96 + 95)
  })

  it("keeps the name of a single leftover project", () => {
    const series = chartSeries(sheet(["A", "B", "C", "D", "E"]), 4)
    expect(series[4]?.key).toBe("other")
    expect(series[4]?.project?.name).toBe("E")
  })
})

describe("dayOff", () => {
  function day(fields: Partial<DayCapacity>): DayCapacity {
    return {
      date: "2026-10-21",
      scheduled_minutes: 480,
      capacity_minutes: 480,
      logged_minutes: 0,
      holiday: null,
      absences: [],
      ...fields,
    }
  }
  const part = { kind: "other", start: "08:00", end: "11:00", minutes: 180 }

  it("is null on a normal day", () => {
    expect(dayOff(undefined)).toBeNull()
    expect(dayOff(day({}))).toBeNull()
  })

  it("takes holidays and whole-day absences off entirely", () => {
    expect(dayOff(day({ holiday: "Feiertag" }))).toEqual({ whole: true })
    expect(
      dayOff(
        day({
          capacity_minutes: 0,
          absences: [
            { kind: "vacation", start: null, end: null, minutes: null },
            part,
          ] as DayCapacity["absences"],
        }),
      ),
    ).toEqual({ whole: true })
  })

  it("counts what partial absences take from the target", () => {
    const absences = [part, part] as DayCapacity["absences"] // overlapping
    expect(dayOff(day({ capacity_minutes: 300, absences }))).toEqual({
      whole: false,
      minutes: 180,
    })
    // Without weekly hours, their own minutes.
    expect(
      dayOff(day({ scheduled_minutes: 0, capacity_minutes: 0, absences })),
    ).toEqual({ whole: false, minutes: 360 })
  })

  describe("isFreeDay", () => {
    it("follows the weekly hours, or the weekend without any", () => {
      const friday = day({ date: "2026-10-23", scheduled_minutes: 0 })
      expect(isFreeDay("2026-10-23", friday, true)).toBe(true)
      expect(isFreeDay("2026-10-23", friday, false)).toBe(false)
      const saturday = day({ date: "2026-10-24" })
      expect(isFreeDay("2026-10-24", saturday, true)).toBe(false)
      expect(isFreeDay("2026-10-24", saturday, false)).toBe(true)
      expect(isFreeDay("2026-10-24", undefined, true)).toBe(true)
    })

    it("is free on a holiday or a whole day off", () => {
      expect(isFreeDay("2026-10-21", day({ holiday: "Feiertag" }), true)).toBe(
        true,
      )
    })
  })
})
