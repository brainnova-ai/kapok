import { describe, expect, it } from "vitest"

import { firstName } from "./names"

describe("firstName", () => {
  it("takes the first word", () => {
    expect(firstName("Mia Muster")).toBe("Mia")
    expect(firstName(" Alex  Beispiel ")).toBe("Alex")
  })
})
