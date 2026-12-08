import { describe, expect, it } from "vitest"

import {
  AbsenceKind,
  type AbsenceRead,
  type WorkScheduleRead,
} from "@/api/generated/model"
import { clockItems, overlappingAbsences } from "./absenceForm"
import {
  absencesOn,
  isWeekend,
  monthDays,
  partOn,
  shiftMonth,
  shiftWeek,
} from "./calendar"
import { scheduleOn } from "./schedule"
import { parseDayInputs, toDayInputs } from "./scheduleForm"

const user = { id: "u1", name: "Anna", avatar_url: null }

describe("calendar", () => {
  it("lists a month's days, also in February of a leap year", () => {
    expect(monthDays("2026-10-08")).toHaveLength(31)
    expect(monthDays("2028-02-10").at(-1)).toBe("2028-02-29")
  })

  it("moves by months across years", () => {
    expect(shiftMonth("2026-12-15", 1)).toBe("2027-01-01")
    expect(shiftMonth("2026-01-31", -1)).toBe("2025-12-01")
  })

  it("moves by weeks", () => {
    expect(shiftWeek("2026-12-28", 1)).toBe("2027-01-04")
  })

  it("knows weekends and absences, earliest first on a shared day", () => {
    expect(isWeekend("2026-10-10")).toBe(true)
    expect(isWeekend("2026-10-12")).toBe(false)
    const absence = (
      id: string,
      start_date: string,
      end_date: string,
      partial_days: AbsenceRead["partial_days"] = [],
    ) => ({ id, user, start_date, end_date, partial_days }) as AbsenceRead
    const part = (start: string, end: string) => ({
      date: "2026-10-13",
      start,
      end,
      minutes: 0,
    })
    const absences = [
      absence("afternoon", "2026-10-13", "2026-10-13", [
        part("13:00:00", "17:00:00"),
      ]),
      absence("week", "2026-10-12", "2026-10-14", [
        part("08:00:00", "12:00:00"),
      ]),
    ]
    expect(absencesOn(absences, "u1", "2026-10-13").map((a) => a.id)).toEqual([
      "week",
      "afternoon",
    ])
    expect(partOn(absences[1] as AbsenceRead, "2026-10-12")).toBeUndefined()
    expect(absencesOn(absences, "u1", "2026-10-15")).toEqual([])
    expect(absencesOn(absences, "u2", "2026-10-13")).toEqual([])
  })
})

describe("schedule", () => {
  const version = (valid_from: string) =>
    ({
      id: valid_from,
      user,
      valid_from,
      weekday_minutes: [],
    }) as unknown as WorkScheduleRead

  it("picks the version in force on a day", () => {
    const versions = [version("2026-01-01"), version("2026-07-01")]
    expect(scheduleOn(versions, "2026-06-30")?.valid_from).toBe("2026-01-01")
    expect(scheduleOn(versions, "2026-07-01")?.valid_from).toBe("2026-07-01")
    expect(scheduleOn(versions, "2025-12-31")).toBeUndefined()
  })

  it("turns typed hours into minutes and back", () => {
    expect(parseDayInputs(["8", "7:30", "4,5", "", "0", "", ""])).toEqual([
      480, 450, 270, 0, 0, 0, 0,
    ])
    expect(parseDayInputs(["acht", "", "", "", "", "", ""])).toBeNull()
    expect(parseDayInputs(["25", "", "", "", "", "", ""])).toBeNull()
    expect(toDayInputs([480, 0, 270, 0, 0, 0, 0])).toEqual([
      "8:00",
      "",
      "4:30",
      "",
      "",
      "",
      "",
    ])
  })
})

describe("overlapping absences", () => {
  const values = (
    partialDays: { date: string; start: string; end: string }[] = [],
  ) => ({
    userId: "u1",
    kind: AbsenceKind.sick,
    startDate: "2026-10-13",
    endDate: "2026-10-14",
    partialDays,
    note: "",
  })
  const other = (partial_days: AbsenceRead["partial_days"] = [], id = "o1") =>
    ({
      id,
      user,
      start_date: "2026-10-12",
      end_date: "2026-10-13",
      partial_days,
    }) as AbsenceRead
  const afternoon = {
    date: "2026-10-13",
    start: "13:00:00",
    end: "17:00:00",
    minutes: 240,
  }

  it("finds whole days and overlapping times, but not itself", () => {
    expect(overlappingAbsences(values(), [other()])).toHaveLength(1)
    expect(overlappingAbsences(values(), [other()], "o1")).toEqual([])
    const morning = { date: "2026-10-13", start: "08:00", end: "12:00" }
    expect(
      overlappingAbsences(values([morning]), [other([afternoon])]),
    ).toEqual([])
    expect(
      overlappingAbsences(values([{ ...morning, end: "14:00" }]), [
        other([afternoon]),
      ]),
    ).toHaveLength(1)
  })
})

describe("clockItems", () => {
  it("offers quarter hours of the working day, and keeps another time", () => {
    const values = clockItems("08:00").map((item) => item.value)
    expect(values[0]).toBe("06:00")
    expect(values.at(-1)).toBe("22:00")
    expect(values).toHaveLength(65)
    expect(clockItems("07:10").map((item) => item.value)).toContain("07:10")
    expect(clockItems("")).toHaveLength(65)
  })
})
