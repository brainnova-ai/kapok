import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { isChunkLoadError, reloadForNewBuild } from "./newBuild"

describe("isChunkLoadError", () => {
  it("knows each browser's wording", () => {
    for (const message of [
      "Failed to fetch dynamically imported module: https://kapok.example.com/assets/x.js",
      "error loading dynamically imported module: https://kapok.example.com/assets/x.js",
      "Importing a module script failed.",
      "Unable to preload CSS for /assets/x.css",
    ]) {
      expect(isChunkLoadError(new TypeError(message))).toBe(true)
    }
    expect(isChunkLoadError(new Error("x is undefined"))).toBe(false)
    expect(isChunkLoadError("Importing a module script failed.")).toBe(false)
  })
})

describe("reloadForNewBuild", () => {
  const reload = vi.fn()

  beforeEach(() => {
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      reload,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    reload.mockReset()
    sessionStorage.clear()
  })

  it("reloads once a minute at most", () => {
    vi.useFakeTimers()
    expect(reloadForNewBuild()).toBe(true)
    expect(reloadForNewBuild()).toBe(false)
    vi.advanceTimersByTime(61_000)
    expect(reloadForNewBuild()).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })
})
