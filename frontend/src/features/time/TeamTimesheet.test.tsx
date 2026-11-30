import { render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DayCapacity, TeamMemberCapacity } from "@/api/generated/model"
import { weekDays } from "@/lib/dates"

import { TeamTimesheet } from "./TeamTimesheet"

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
    to,
    search,
  }: {
    children: ReactNode
    className?: string
    to: string
    search: { user: string; week: string }
  }) => (
    <a
      className={className}
      href={`${to}?user=${search.user}&week=${search.week}`}
    >
      {children}
    </a>
  ),
}))

const data = vi.hoisted(() => ({ team: [] as unknown[] }))
vi.mock("@/api/generated/capacity/capacity", () => ({
  useGetTeamCapacity: () => ({
    isPending: false,
    isError: false,
    data: data.team,
  }),
}))

const days = weekDays("2026-10-19")

function day(
  date: string,
  logged: number,
  absences: DayCapacity["absences"] = [],
): DayCapacity {
  const weekday = (new Date(`${date}T12:00:00`).getDay() + 6) % 7
  return {
    date,
    // Monday to Friday, 8 h.
    scheduled_minutes: weekday < 5 ? 480 : 0,
    capacity_minutes: absences.length > 0 || weekday >= 5 ? 0 : 480,
    logged_minutes: logged,
    holiday: null,
    absences,
  }
}

function member(
  id: string,
  name: string,
  memberDays: DayCapacity[],
  overrides: Partial<TeamMemberCapacity> = {},
): TeamMemberCapacity {
  return {
    user: { id, name, avatar_url: null } as TeamMemberCapacity["user"],
    has_schedule: true,
    days: memberDays,
    scheduled_minutes: 2400,
    capacity_minutes: 1920,
    logged_minutes: memberDays.reduce((sum, d) => sum + d.logged_minutes, 0),
    balance_minutes: -60,
    balance_before: 300,
    balance_after: 240,
    ...overrides,
  }
}

// After the week shown, so no day of it is today (today's tint wins over grey).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(2026, 9, 26, 12))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("TeamTimesheet", () => {
  it("shows everyone's hours per day, days off greyed, and their totals", () => {
    data.team = [
      member(
        "u1",
        "Anna Beispiel",
        days.map((d, index) =>
          index === 2
            ? day(d, 0, [
                { kind: "vacation", start: null, end: null, minutes: null },
              ])
            : day(d, index < 5 ? 480 : 0),
        ),
      ),
      member(
        "u2",
        "Ben Muster",
        days.map((d, index) => day(d, index === 0 ? 90 : 0)),
        { has_schedule: false },
      ),
    ]
    render(<TeamTimesheet days={days} />)

    const anna = screen.getByRole("row", { name: /Anna Beispiel/ })
    const cells = within(anna).getAllByRole("cell")
    expect(cells[1]).toHaveTextContent("8:00 h")
    expect(cells[3]).toHaveTextContent(/^Urlaub$/)
    expect(cells[3]).toHaveClass("bg-muted")
    expect(cells[1]).not.toHaveClass("bg-muted")
    // Ist, Soll, week to date, overtime.
    expect(cells.slice(8).map((cell) => cell.textContent)).toEqual([
      "32:00 h",
      "32:00 h",
      "-1:00 h",
      "+4:00 h",
    ])
    expect(within(anna).getByRole("link")).toHaveAttribute(
      "href",
      "/timesheet?user=u1&week=2026-10-19",
    )

    const ben = screen.getByRole("row", { name: /Ben Muster/ })
    expect(ben).toHaveTextContent("Keine Arbeitszeit festgelegt")

    // Ben has no weekly hours: the footer compares hours with targets without him.
    const total = screen.getByRole("row", { name: /Summe mit Arbeitszeit/ })
    expect(within(total).getAllByRole("cell")[1]).toHaveTextContent("8:00 h")
    expect(
      within(total)
        .getAllByRole("cell")
        .slice(8, 10)
        .map((cell) => cell.textContent),
    ).toEqual(["32:00 h", "32:00 h"])
  })

  it("greys out the days someone's weekly hours leave free", () => {
    data.team = [
      member(
        "u1",
        "Anna Beispiel",
        days.map((d, index) => ({
          ...day(d, 0),
          scheduled_minutes: index < 4 ? 480 : 0,
        })),
      ),
    ]
    render(<TeamTimesheet days={days} />)
    const cells = within(
      screen.getByRole("row", { name: /Anna Beispiel/ }),
    ).getAllByRole("cell")
    expect(cells[4]).not.toHaveClass("bg-muted")
    expect(cells[5]).toHaveClass("bg-muted") // Friday
  })

  it("matches the days by date, not by position", () => {
    // Last week, still on screen while this week loads.
    data.team = [
      member(
        "u1",
        "Anna Beispiel",
        weekDays("2026-10-12").map((d) => day(d, 480)),
      ),
    ]
    render(<TeamTimesheet days={days} />)
    const cells = within(
      screen.getByRole("row", { name: /Anna Beispiel/ }),
    ).getAllByRole("cell")
    expect(cells[1]).toHaveTextContent("–")
    expect(cells[1]).not.toHaveTextContent("8:00 h")
  })
})
