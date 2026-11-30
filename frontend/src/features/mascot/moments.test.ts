import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { weekDays } from "@/lib/dates"

import {
  dayComplete,
  LOADER_DELAY_MS,
  markShownToday,
  resetShownInPage,
  shownToday,
  stretchDue,
  useDelayed,
  weekComplete,
} from "./moments"

afterEach(() => {
  localStorage.clear()
  resetShownInPage()
  vi.useRealTimers()
})

// Week 43 of 2026: Monday 19 October to Sunday 25 October.
const week = weekDays("2026-10-19")
const at = (day: string, hour = 12) => new Date(`${day}T${hour}:00:00`)

describe("once per day", () => {
  it("remembers the day a moment showed", () => {
    expect(shownToday("stretch", at("2026-10-20"))).toBe(false)
    markShownToday("stretch", at("2026-10-20"))
    expect(shownToday("stretch", at("2026-10-20", 18))).toBe(true)
    expect(shownToday("stretch", at("2026-10-21"))).toBe(false)
  })

  it("keeps the moments apart", () => {
    markShownToday("stretch", at("2026-10-20"))
    expect(shownToday("endOfDay", at("2026-10-20"))).toBe(false)
  })

  it("remembers it for the page when storage fails", () => {
    const blocked = () => {
      throw new Error("blocked")
    }
    const get = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(blocked)
    const set = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(blocked)
    expect(shownToday("stretch")).toBe(false)
    markShownToday("stretch")
    expect(shownToday("stretch")).toBe(true)
    get.mockRestore()
    set.mockRestore()
  })
})

describe("stretchDue", () => {
  it("is due from two hours on", () => {
    expect(stretchDue(2 * 3600 - 1)).toBe(false)
    expect(stretchDue(2 * 3600)).toBe(true)
  })
})

describe("weekComplete", () => {
  const full = { days: week, targetMinutes: 2400, loggedMinutes: 2400 }

  it("shows from Friday on when the target is reached", () => {
    expect(weekComplete({ ...full, now: at("2026-10-23") })).toBe(true)
    expect(weekComplete({ ...full, now: at("2026-10-25") })).toBe(true)
  })

  it("waits for Friday", () => {
    expect(weekComplete({ ...full, now: at("2026-10-22") })).toBe(false)
  })

  it("needs the target reached and a target at all", () => {
    const friday = at("2026-10-23")
    expect(weekComplete({ ...full, loggedMinutes: 2399, now: friday })).toBe(
      false,
    )
    expect(
      weekComplete({
        ...full,
        targetMinutes: 0,
        loggedMinutes: 0,
        now: friday,
      }),
    ).toBe(false)
  })

  it("only for the current week", () => {
    expect(weekComplete({ ...full, now: at("2026-10-30") })).toBe(false)
  })
})

describe("dayComplete", () => {
  it("needs the target reached and no timer running", () => {
    const day = { targetMinutes: 480, loggedMinutes: 495, timerRunning: false }
    expect(dayComplete(day)).toBe(true)
    expect(dayComplete({ ...day, timerRunning: true })).toBe(false)
    expect(dayComplete({ ...day, loggedMinutes: 479 })).toBe(false)
    expect(dayComplete({ ...day, targetMinutes: 0 })).toBe(false)
  })
})

describe("useDelayed", () => {
  it("turns true after the delay", () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useDelayed(LOADER_DELAY_MS))
    expect(result.current).toBe(false)
    act(() => vi.advanceTimersByTime(LOADER_DELAY_MS - 1))
    expect(result.current).toBe(false)
    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe(true)
  })
})
