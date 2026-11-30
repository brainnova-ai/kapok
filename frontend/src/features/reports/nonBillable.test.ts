import { describe, expect, it } from "vitest"

import type { ProjectEstimate } from "@/api/generated/model"

import { nonBillableGroups } from "./nonBillable"

const acme = { id: "a", name: "ACME" }
const globex = { id: "g", name: "Globex" }

function estimate(
  customer: { id: string; name: string },
  name: string,
  estimate_minutes: number,
  non_billable_estimate_minutes: number,
): ProjectEstimate {
  return {
    project: { id: name, key: name, name, color: "teal", is_template: false },
    customer,
    estimate_minutes,
    non_billable_estimate_minutes,
    logged_minutes: 0,
  }
}

describe("nonBillableGroups", () => {
  it("sums per customer, leaving out fully billable projects; the total covers all", () => {
    const result = nonBillableGroups([
      estimate(acme, "Intern", 60, 60),
      estimate(acme, "Website", 390, 150),
      estimate(globex, "App", 120, 0),
    ])
    expect(
      result.groups.map((group) => [
        group.customer.name,
        group.projects.map((row) => row.project.name),
        group.estimate,
        group.nonBillable,
      ]),
    ).toEqual([["ACME", ["Intern", "Website"], 450, 210]])
    expect([result.estimate, result.nonBillable]).toEqual([570, 210])
  })
})
