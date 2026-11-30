import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { pixelKeys, slothPoseNames, slothPoses } from "./poses"
import { buildSlothPaths, Sloth, slothPaths, slothSize } from "./Sloth"

describe("slothPoses", () => {
  it.each(slothPoseNames)(
    "%s is rectangular and uses only known letters",
    (pose) => {
      const rows = slothPoses[pose]
      const cols = rows[0].length
      for (const row of rows) {
        expect(row).toHaveLength(cols)
        for (const ch of row) {
          expect([".", ...pixelKeys]).toContain(ch)
        }
      }
    },
  )
})

describe("buildSlothPaths", () => {
  it("turns horizontal runs into 1-unit-high rects per color", () => {
    expect(buildSlothPaths(["EEF.", ".WW."])).toEqual({
      E: "M0 0h2v1h-2z",
      F: "M2 0h1v1h-1z",
      W: "M1 1h2v1h-2z",
    })
  })

  it("leaves out colors a pose doesn't use", () => {
    expect(slothPaths("face").O).toBeUndefined()
    expect(slothPaths("facevac").O).toBeDefined()
  })

  it("memoizes per pose", () => {
    expect(slothPaths("sit")).toBe(slothPaths("sit"))
  })
})

describe("Sloth", () => {
  it("sizes in whole pixels", () => {
    expect(slothSize("sit", 4)).toEqual({ width: 64, height: 80 })
    expect(slothSize("face", 2.4)).toEqual({ width: 20, height: 20 })
    expect(slothSize("face", 0)).toEqual({ width: 10, height: 10 })
  })

  it("is an image with a translated name", () => {
    render(<Sloth pose="sit" scale={2} />)
    const img = screen.getByRole("img", { name: "Fauli, das Faultier" })
    expect(img).toHaveStyle({ width: "32px", height: "40px" })
    expect(img.querySelectorAll("svg")).toHaveLength(1)
  })

  it("stacks the alt frame and can be decorative", () => {
    const { container } = render(
      <Sloth pose="sit" alt="blink" scale={2} decorative />,
    )
    expect(screen.queryByRole("img")).toBeNull()
    const frames = container.querySelectorAll("svg")
    expect(frames).toHaveLength(2)
    expect(frames[1]).toHaveStyle({ opacity: "0" })
  })
})
