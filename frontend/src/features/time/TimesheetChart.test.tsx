import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import type { DayCapacity } from "@/api/generated/model"
import { weekDays } from "@/lib/dates"

import { TimesheetChart } from "./TimesheetChart"
import { buildTimesheet } from "./timesheet"

const days = weekDays("2026-10-26")

function day(date: string, fields: Partial<DayCapacity> = {}): DayCapacity {
  return {
    date,
    scheduled_minutes: 480,
    capacity_minutes: 480,
    logged_minutes: 0,
    holiday: null,
    absences: [],
    ...fields,
  }
}

/** Which of the week's days are shaded as free. */
function shaded(container: HTMLElement): boolean[] {
  const grid = container.querySelector("[aria-hidden].grid-cols-7")
  return [...(grid?.children ?? [])].map((cell) =>
    cell.classList.contains("bg-muted/50"),
  )
}

describe("TimesheetChart", () => {
  it("shades the weekend while the week's capacity is unknown", () => {
    const { container } = render(
      <TimesheetChart days={days} sheet={buildTimesheet([], days)} />,
    )
    expect(shaded(container)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      true,
    ])
  })

  // A whole day off isn't shaded: it gets its hatched bar (the day's target) instead.
  it("shades holidays and the days the weekly hours leave free", () => {
    const capacityDays = days.map((date, index) =>
      index === 1
        ? day(date, {
            capacity_minutes: 0,
            absences: [
              { kind: "vacation", start: null, end: null, minutes: null },
            ],
          })
        : index === 2
          ? // Part of the day off: still a working day.
            day(date, {
              capacity_minutes: 300,
              absences: [
                { kind: "other", start: "08:00", end: "11:00", minutes: 180 },
              ],
            })
          : index === 4
            ? day(date, { scheduled_minutes: 0, capacity_minutes: 0 })
            : index === 6
              ? day(date, { holiday: "Allerheiligen" })
              : index === 5
                ? day(date, { scheduled_minutes: 0, capacity_minutes: 0 })
                : day(date),
    )
    const { container } = render(
      <TimesheetChart
        days={days}
        sheet={buildTimesheet([], days)}
        capacityDays={capacityDays}
        hasSchedule
      />,
    )
    expect(shaded(container)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
      true,
    ])
  })
})
