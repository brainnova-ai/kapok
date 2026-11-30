import type { TFunction } from "i18next"
import { describe, expect, it } from "vitest"

import type { ProjectRead } from "@/api/generated/model"

import {
  type ProjectFormValues,
  projectFormDefaults,
  projectFormSchema,
  toProjectPayload,
} from "./projectForm"

const t = ((key: string) => key) as unknown as TFunction

const valid: ProjectFormValues = {
  isTemplate: false,
  customerId: "0199a0c0-0000-7000-8000-000000000000",
  name: "Website",
  color: null,
  billableDefault: true,
  rate: "",
  budget: "",
  budgetPeriod: "total",
  owners: [{ id: "u-anna", name: "Anna", avatar_url: null }],
  githubRepos: "",
}

describe("projectFormSchema", () => {
  it("accepts a valid project, and a template without a customer", () => {
    expect(projectFormSchema(t).safeParse(valid).success).toBe(true)
    const template = { ...valid, isTemplate: true, customerId: "" }
    expect(projectFormSchema(t).safeParse(template).success).toBe(true)
  })

  it.each([
    { customerId: "" },
    { name: "  " },
    { rate: "abc" },
    { budget: "zwölf" },
    { githubRepos: "globex_db" },
  ])("rejects %o", (change) => {
    expect(
      projectFormSchema(t).safeParse({ ...valid, ...change }).success,
    ).toBe(false)
  })
})

describe("toProjectPayload", () => {
  it("sends a template without customer and billing", () => {
    expect(
      toProjectPayload({
        ...valid,
        isTemplate: true,
        rate: "95",
        budget: "10",
      }),
    ).toEqual({
      is_template: true,
      name: "Website",
      color: null,
      billable_default: true,
      owner_ids: ["u-anna"],
    })
  })

  it("converts German amounts and hours", () => {
    expect(
      toProjectPayload({
        ...valid,
        name: " Web ",
        rate: "95,50",
        budget: "12,5",
      }),
    ).toEqual({
      customer_id: valid.customerId,
      name: "Web",
      color: null,
      billable_default: true,
      hourly_rate_cents: 9550,
      budget_minutes: 750,
      budget_period: "total",
      owner_ids: ["u-anna"],
      github_repos: [],
    })
  })

  it("takes GitHub repos as typed, links and duplicates included", () => {
    const payload = toProjectPayload({
      ...valid,
      githubRepos:
        "Acme/Web, https://github.com/acme/app.git\nacme/web  acme/docs/",
    })
    expect(payload.github_repos).toEqual(["acme/web", "acme/app", "acme/docs"])
  })

  it("sends empty rate and budget as null", () => {
    const payload = toProjectPayload(valid)
    expect(payload.hourly_rate_cents).toBeNull()
    expect(payload.budget_minutes).toBeNull()
  })
})

describe("projectFormDefaults", () => {
  const me = { id: "u-me", name: "Ich", avatar_url: null }

  it("makes you the owner of a new project, but keeps an edited one's owners", () => {
    expect(projectFormDefaults(undefined, undefined, false, me).owners).toEqual(
      [me],
    )
    const project = { owners: [], is_template: false } as unknown as ProjectRead
    expect(projectFormDefaults(project, undefined, false, me).owners).toEqual(
      [],
    )
  })
})
