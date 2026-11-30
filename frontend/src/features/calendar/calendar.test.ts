import type { TFunction } from "i18next"
import { describe, expect, it } from "vitest"

import { connectHref } from "./CalendarDialog"
import { calendarResult } from "./useCalendarResult"

const t = ((key: string) => key) as unknown as TFunction

describe("calendar connection", () => {
  it("comes back to the page it started on", () => {
    expect(
      connectHref({ pathname: "/timesheet", search: "?week=2026-11-09" }),
    ).toBe("/api/calendar/connect?next=%2Ftimesheet%3Fweek%3D2026-11-09")
  })

  it("says how connecting went", () => {
    expect(calendarResult(t, "?calendar=connected")).toEqual({
      ok: true,
      text: "calendar.toast.connected",
    })
    expect(calendarResult(t, "?calendar_error=calendar_wrong_account")).toEqual(
      {
        ok: false,
        text: "calendar.errors.wrongAccount",
      },
    )
    expect(calendarResult(t, "?calendar_error=anything")?.text).toBe(
      "calendar.errors.failed",
    )
    expect(calendarResult(t, "?week=2026-11-09")).toBeNull()
  })
})
