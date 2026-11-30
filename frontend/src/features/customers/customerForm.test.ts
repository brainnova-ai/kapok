import { describe, expect, it } from "vitest"

import i18n from "@/i18n"

import {
  customerFormDefaults,
  customerFormSchema,
  toCustomerPayload,
} from "./customerForm"

const schema = customerFormSchema(i18n.t)

function messages(values: {
  name: string
  rate: string
  website?: string
}): string[] {
  const result = schema.safeParse({ website: "", ...values })
  return result.success ? [] : result.error.issues.map((issue) => issue.message)
}

describe("customer form", () => {
  it("accepts a name with and without a rate", () => {
    expect(messages({ name: "ACME", rate: "" })).toEqual([])
    expect(messages({ name: "ACME", rate: "1.234,50" })).toEqual([])
  })

  it("requires a name that is not just whitespace", () => {
    expect(messages({ name: "   ", rate: "" })).toEqual([
      "Bitte gib einen Namen ein.",
    ])
  })

  it("limits the name to the backend's maximum", () => {
    expect(messages({ name: "x".repeat(200), rate: "" })).toEqual([])
    expect(messages({ name: "x".repeat(201), rate: "" })).toEqual([
      "Der Name darf höchstens 200 Zeichen lang sein.",
    ])
  })

  it("rejects rates that are not amounts or out of range", () => {
    expect(messages({ name: "ACME", rate: "abc" })).toEqual([
      "Bitte gib einen Betrag wie 95,00 ein.",
    ])
    expect(messages({ name: "ACME", rate: "-5" })).toHaveLength(1)
    expect(messages({ name: "ACME", rate: "100.000,01" })).toHaveLength(1)
  })

  it("converts form values to the API payload", () => {
    expect(
      toCustomerPayload({
        name: " ACME ",
        rate: "95,50",
        website: " acme.de ",
      }),
    ).toEqual({
      name: "ACME",
      default_hourly_rate_cents: 9550,
      website: "acme.de",
    })
    expect(toCustomerPayload({ name: "ACME", rate: "", website: "" })).toEqual({
      name: "ACME",
      default_hourly_rate_cents: null,
      website: "",
    })
  })

  it("prefills from an existing customer", () => {
    const customer = {
      id: "01a0dcc1-ecf2-71c0-9d8d-3c03ed6e1bd1",
      name: "ACME",
      default_hourly_rate_cents: 123450,
      website: "acme.de",
      logo_url: null,
      logo_from_website: false,
      archived_at: null,
      created_at: "2026-09-26T08:00:00Z",
      updated_at: "2026-09-26T08:00:00Z",
    }
    expect(customerFormDefaults(customer)).toEqual({
      name: "ACME",
      rate: "1.234,50",
      website: "acme.de",
    })
    expect(customerFormDefaults()).toEqual({ name: "", rate: "", website: "" })
  })

  it("takes a website with a dot and no spaces", () => {
    expect(messages({ name: "ACME", rate: "", website: "acme.de" })).toEqual([])
    expect(
      messages({ name: "ACME", rate: "", website: "https://www.acme.de/" }),
    ).toEqual([])
    expect(messages({ name: "ACME", rate: "", website: "acme" })).toEqual([
      "Bitte eine Adresse wie acme.de angeben.",
    ])
  })
})
