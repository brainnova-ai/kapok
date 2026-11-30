import type { TFunction } from "i18next"
import { z } from "zod"

import type { CustomerCreate, CustomerRead } from "@/api/generated/model"
import {
  createCustomerBodyNameMax as NAME_MAX,
  createCustomerBodyDefaultHourlyRateCentsOneMax as RATE_MAX_CENTS,
  createCustomerBodyWebsiteOneMax as WEBSITE_MAX,
} from "@/api/generated/zod/customers/customers.zod"
import { formatEuro, formatEuroInput, parseEuro } from "@/lib/format"

/** What the form edits: the rate is German text ("95,50") until it is submitted. */
export interface CustomerFormValues {
  name: string
  rate: string
  /** "acme.de" or a full address; empty for none. */
  website: string
}

export function customerFormDefaults(
  customer?: CustomerRead,
): CustomerFormValues {
  return {
    name: customer?.name ?? "",
    rate: formatEuroInput(customer?.default_hourly_rate_cents),
    website: customer?.website ?? "",
  }
}

/** Form validation with the backend's limits (from the generated schema) and translated messages. */
export function customerFormSchema(t: TFunction) {
  return z.object({
    name: z
      .string()
      .trim()
      .min(1, t("customers.form.nameRequired"))
      .max(NAME_MAX, t("customers.form.nameTooLong", { max: NAME_MAX })),
    rate: z
      .string()
      .refine(
        (value) => !Number.isNaN(parseEuro(value)),
        t("customers.form.rateInvalid"),
      )
      .refine(
        (value) => {
          const cents = parseEuro(value)
          return (
            cents === null ||
            Number.isNaN(cents) ||
            (cents >= 0 && cents <= RATE_MAX_CENTS)
          )
        },
        t("customers.form.rateOutOfRange", { max: formatEuro(RATE_MAX_CENTS) }),
      ),
    // Loose: something with a dot and no spaces; the backend fetches what it can.
    website: z
      .string()
      .trim()
      .max(WEBSITE_MAX, t("customers.form.websiteInvalid"))
      .refine(
        (value) => value === "" || /^\S+\.\S+$/.test(value),
        t("customers.form.websiteInvalid"),
      ),
  }) satisfies z.ZodType<CustomerFormValues>
}

export function toCustomerPayload(values: CustomerFormValues): CustomerCreate {
  return {
    name: values.name.trim(),
    default_hourly_rate_cents: parseEuro(values.rate),
    // "" removes it on an edit; a new customer gets none.
    website: values.website.trim(),
  }
}
