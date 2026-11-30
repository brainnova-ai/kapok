import { describe, expect, it } from "vitest"

import type {
  AbsenceKind,
  AbsenceRead,
  WorkScheduleRead,
} from "@/api/generated/model"
import {
  daysBetween,
  nextVacation,
  returnDay,
  runPosition,
  vacationOn,
} from "./vacation"

const mia = { id: "u1", name: "Mia Muster", avatar_url: null }
const lea = { id: "u2", name: "Lea Probst", avatar_url: null }

function absence(
  start_date: string,
  end_date: string,
  overrides: Partial<AbsenceRead> & { kind?: AbsenceKind } = {},
): AbsenceRead {
  return {
    id: `${start_date}-${end_date}`,
    user: mia,
    kind: "vacation",
    start_date,
    end_date,
    partial_days: [],
    note: "",
    archived_at: null,
    created_at: "2026-10-01T00:00:00Z",
    ...overrides,
  }
}

function schedule(
  valid_from: string,
  weekday_minutes: number[],
): WorkScheduleRead {
  return {
    id: valid_from,
    user: mia,
    valid_from,
    weekday_minutes,
    archived_at: null,
    created_at: "2026-01-01T00:00:00Z",
  }
}

describe("nextVacation", () => {
  it("finds the earliest vacation starting today or later, of anyone", () => {
    const next = nextVacation(
      [
        absence("2026-11-20", "2026-11-27"),
        absence("2026-10-28", "2026-11-06", { user: lea }),
        absence("2026-10-10", "2026-10-25"), // running already
        absence("2026-10-21", "2026-10-21", { kind: "sick" }),
      ],
      "2026-10-20",
    )
    expect(next?.user.name).toBe("Lea Probst")
    expect(next?.start_date).toBe("2026-10-28")
  })

  it("counts one starting today and is undefined without any", () => {
    expect(
      nextVacation([absence("2026-10-20", "2026-10-22")], "2026-10-20"),
    ).toBeDefined()
    expect(
      nextVacation([absence("2026-10-01", "2026-10-02")], "2026-10-20"),
    ).toBeUndefined()
  })
})

describe("vacationOn", () => {
  it("finds the person's vacation covering a day, not sick days", () => {
    const list = [
      absence("2026-10-28", "2026-11-06"),
      absence("2026-10-20", "2026-10-30", { kind: "sick", user: lea }),
    ]
    expect(vacationOn(list, mia.id, "2026-10-30")?.start_date).toBe(
      "2026-10-28",
    )
    expect(vacationOn(list, mia.id, "2026-11-07")).toBeUndefined()
    expect(vacationOn(list, lea.id, "2026-10-28")).toBeUndefined()
  })
})

describe("returnDay", () => {
  it("is the next Monday to Friday without a schedule", () => {
    // Friday 06.11.2026 → Monday 09.11.
    expect(returnDay("2026-11-06")).toBe("2026-11-09")
    expect(returnDay("2026-11-03")).toBe("2026-11-04")
  })

  it("follows the person's working days", () => {
    // Works Monday to Thursday only: back after Wednesday is Thursday, after Thursday Monday.
    const versions = [schedule("2026-01-01", [480, 480, 480, 480, 0, 0, 0])]
    expect(returnDay("2026-11-04", versions)).toBe("2026-11-05")
    expect(returnDay("2026-11-05", versions)).toBe("2026-11-09")
  })

  it("ignores a schedule without hours and skips holidays", () => {
    const empty = [schedule("2026-01-01", [0, 0, 0, 0, 0, 0, 0])]
    expect(returnDay("2026-11-06", empty)).toBe("2026-11-09")
    expect(returnDay("2026-12-24", [], new Set(["2026-12-25"]))).toBe(
      "2026-12-28",
    )
  })
})

describe("runPosition", () => {
  const vacation = absence("2026-10-28", "2026-11-03", {
    partial_days: [
      { date: "2026-11-03", start: "08:00:00", end: "12:00:00", minutes: 240 },
    ],
  })

  it("joins the whole days of a vacation and starts at its first day", () => {
    expect(runPosition(vacation, "2026-10-28", "2026-10-01")).toEqual({
      joinsPrevious: false,
      joinsNext: true,
      start: true,
    })
    expect(runPosition(vacation, "2026-10-29", "2026-10-01")).toEqual({
      joinsPrevious: true,
      joinsNext: true,
      start: false,
    })
  })

  it("starts again at the first day shown and leaves partial days apart", () => {
    // Nothing to join before the first day shown, although the vacation runs on.
    expect(runPosition(vacation, "2026-11-01", "2026-11-01")).toEqual({
      joinsPrevious: false,
      joinsNext: true,
      start: true,
    })
    expect(runPosition(vacation, "2026-11-02", "2026-11-01").joinsNext).toBe(
      false,
    )
    expect(runPosition(vacation, "2026-11-03", "2026-11-01")).toEqual({
      joinsPrevious: false,
      joinsNext: false,
      start: false,
    })
  })
})

describe("helpers", () => {
  it("counts days", () => {
    expect(daysBetween("2026-10-20", "2026-10-28")).toBe(8)
    // Across the switch to winter time.
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2)
  })
})
