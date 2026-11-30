import { describe, expect, it } from "vitest"

import { usageLevel, usagePercent } from "./usage"

describe("usage", () => {
  it("is near from 80 % and over once exceeded", () => {
    expect(usageLevel(79, 100)).toBe("ok")
    expect(usageLevel(80, 100)).toBe("near")
    expect(usageLevel(100, 100)).toBe("near")
    expect(usageLevel(101, 100)).toBe("over")
  })

  it("caps the bar at 100 % and treats a plan of 0 as full", () => {
    expect(usagePercent(50, 200)).toBe(25)
    expect(usagePercent(300, 200)).toBe(100)
    expect(usagePercent(0, 0)).toBe(100)
  })
})
