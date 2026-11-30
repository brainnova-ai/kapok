import type { TFunction } from "i18next"
import { z } from "zod"

import type { CostRateCreate } from "@/api/generated/model"
import { createCostRateBodyHourlyCostCentsMax as RATE_MAX } from "@/api/generated/zod/costs/costs.zod"
import { today } from "@/lib/dates"
import { formatEuro, parseEuro } from "@/lib/format"

/** What the form edits: a start date and the hourly cost as typed ("55" or "55,50"). */
export interface CostRateFormValues {
  validFrom: string
  rate: string
}

/** A new rate starts today. */
export function costRateFormDefaults(): CostRateFormValues {
  return { validFrom: today(), rate: "" }
}

/** The typed rate in cents; null if it isn't an amount the backend accepts. */
export function parseRate(input: string): number | null {
  const cents = parseEuro(input)
  return cents !== null &&
    !Number.isNaN(cents) &&
    cents >= 0 &&
    cents <= RATE_MAX
    ? cents
    : null
}

/** Form validation with the backend's limit and translated messages. */
export function costRateFormSchema(t: TFunction) {
  return z.object({
    validFrom: z.string().min(1, t("costRates.dialog.dateRequired")),
    rate: z.string().refine(
      // Empty is fine: then there is no new rate, and saving just closes.
      (value) => value.trim() === "" || parseRate(value) !== null,
      t("costRates.dialog.rateInvalid", { max: formatEuro(RATE_MAX) }),
    ),
  }) satisfies z.ZodType<CostRateFormValues>
}

/** The request body; null without a rate (empty: nothing new to save). */
export function toCostRatePayload(
  values: CostRateFormValues,
  userId: string,
): CostRateCreate | null {
  const cents = parseRate(values.rate)
  return cents === null
    ? null
    : {
        user_id: userId,
        valid_from: values.validFrom,
        hourly_cost_cents: cents,
      }
}
