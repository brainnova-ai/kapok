import { describe, expect, it } from "vitest"

import { createCostRateBodyHourlyCostCentsMax as RATE_MAX } from "@/api/generated/zod/costs/costs.zod"
import i18n, { languages } from "@/i18n"
import { formatEuro } from "@/lib/format"

import { parseRate, toCostRatePayload } from "./costRateForm"

describe("cost rate form", () => {
  it("reads German amounts into cents", () => {
    expect(parseRate("55")).toBe(5500)
    expect(parseRate("55,50")).toBe(5550)
    expect(parseRate("abc")).toBeNull()
    expect(parseRate("-1")).toBeNull()
  })

  it.each(languages)(
    "accepts every amount the %s hints suggest",
    (language) => {
      // Amounts are typed in German format in every UI language.
      const t = i18n.getFixedT(language)
      const hints = [
        t("costRates.dialog.rateInvalid", { max: formatEuro(RATE_MAX) }),
        t("costRates.dialog.ratePlaceholder"),
      ]
      const amounts = hints.flatMap(
        (hint) =>
          hint.match(/\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?/g) ?? [],
      )

      expect(amounts.length).toBeGreaterThanOrEqual(3)
      for (const amount of amounts) {
        expect(parseRate(amount), amount).not.toBeNull()
      }
    },
  )

  it("builds the request body", () => {
    expect(
      toCostRatePayload({ validFrom: "2026-10-01", rate: "60" }, "user-1"),
    ).toEqual({
      user_id: "user-1",
      valid_from: "2026-10-01",
      hourly_cost_cents: 6000,
    })
    expect(
      toCostRatePayload({ validFrom: "2026-10-01", rate: "" }, "user-1"),
    ).toBeNull()
  })
})
