import { describe, expect, it } from "vitest"

import { reportFileName } from "./exportCustomerReport"

describe("reportFileName", () => {
  it("names a whole month by month and year", () => {
    expect(
      reportFileName("Stundenbericht", "ACME GmbH", {
        from: "2026-09-01",
        to: "2026-09-30",
      }),
    ).toBe("Stundenbericht ACME GmbH 09-2026.pdf")
  })

  it("names any other range by both days", () => {
    expect(
      reportFileName("Stundenbericht", "ACME GmbH", {
        from: "2026-09-01",
        to: "2026-09-15",
      }),
    ).toBe("Stundenbericht ACME GmbH 01.09.2026-15.09.2026.pdf")
    expect(
      reportFileName("Stundenbericht", "ACME", {
        from: "2026-01-01",
        to: "2026-12-31",
      }),
    ).toBe("Stundenbericht ACME 01.01.2026-31.12.2026.pdf")
  })

  it("drops characters file systems refuse", () => {
    expect(
      reportFileName("Stundenbericht", 'A/B: "C" <D>?', {
        from: "2026-02-01",
        to: "2026-02-28",
      }),
    ).toBe("Stundenbericht AB C D 02-2026.pdf")
  })
})
