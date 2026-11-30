import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import {
  MASCOT_STORAGE_KEY,
  mascotDefaults,
  readMascotSettings,
  reloadMascotSettings,
  setMascotSettings,
  useMascot,
} from "./preference"

afterEach(() => {
  localStorage.clear()
  reloadMascotSettings()
})

describe("mascot settings", () => {
  it("defaults to always, without the end-of-day toast", () => {
    expect(readMascotSettings()).toEqual({
      mascot: "always",
      endOfDayToast: false,
    })
    expect(mascotDefaults.mascot).toBe("always")
  })

  it("falls back to defaults for invalid or broken values", () => {
    localStorage.setItem(
      MASCOT_STORAGE_KEY,
      JSON.stringify({ mascot: "loud", endOfDayToast: "yes" }),
    )
    expect(readMascotSettings()).toEqual(mascotDefaults)
    localStorage.setItem(MASCOT_STORAGE_KEY, "{not json")
    expect(readMascotSettings()).toEqual(mascotDefaults)
  })

  it("writes to storage and reads it back", () => {
    setMascotSettings({ mascot: "successes" })
    setMascotSettings({ endOfDayToast: true })
    expect(
      JSON.parse(localStorage.getItem(MASCOT_STORAGE_KEY) ?? "{}"),
    ).toEqual({ mascot: "successes", endOfDayToast: true })
    expect(readMascotSettings()).toEqual({
      mascot: "successes",
      endOfDayToast: true,
    })
  })
})

describe("useMascot", () => {
  it("shows everything by default", () => {
    const { result } = renderHook(() => useMascot())
    expect(result.current).toEqual({
      preference: "always",
      showAmbient: true,
      showSuccess: true,
      endOfDayToast: false,
    })
  })

  it("keeps only successes, or nothing, and updates live", () => {
    const { result } = renderHook(() => useMascot())
    act(() => setMascotSettings({ mascot: "successes" }))
    expect(result.current.showAmbient).toBe(false)
    expect(result.current.showSuccess).toBe(true)
    act(() => setMascotSettings({ mascot: "off", endOfDayToast: true }))
    expect(result.current.showAmbient).toBe(false)
    expect(result.current.showSuccess).toBe(false)
    expect(result.current.endOfDayToast).toBe(true)
  })
})
