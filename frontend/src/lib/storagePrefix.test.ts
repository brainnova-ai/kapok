import { beforeEach, describe, expect, it } from "vitest"

import { renameStoredKeys } from "./storagePrefix"

describe("renameStoredKeys", () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it("moves old keys to the new prefix", () => {
    localStorage.setItem("brainnova-pm.language", "en")
    localStorage.setItem("brainnova-pm.people-sort", '{"column":"name"}')
    localStorage.setItem("other", "x")

    renameStoredKeys()

    expect(localStorage.getItem("kapok.language")).toBe("en")
    expect(localStorage.getItem("kapok.people-sort")).toBe('{"column":"name"}')
    expect(localStorage.getItem("brainnova-pm.language")).toBeNull()
    expect(localStorage.getItem("brainnova-pm.people-sort")).toBeNull()
    expect(localStorage.getItem("other")).toBe("x")
  })

  it("keeps a value already stored under the new key", () => {
    localStorage.setItem("brainnova-pm.language", "en")
    localStorage.setItem("kapok.language", "de")

    renameStoredKeys()

    expect(localStorage.getItem("kapok.language")).toBe("de")
    expect(localStorage.getItem("brainnova-pm.language")).toBeNull()
  })
})
