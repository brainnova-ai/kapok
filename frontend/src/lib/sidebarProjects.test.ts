import { describe, expect, it } from "vitest"

import { groupByCustomer, sortByName } from "./sidebarProjects"

describe("sortByName", () => {
  it("sorts by name, ignoring case and accents, the German way", () => {
    const projects = ["umbrella-Shop", "Ärzte-Portal", "Globex", "UMS"].map(
      (name) => ({ name }),
    )
    expect(sortByName(projects).map((p) => p.name)).toEqual([
      "Ärzte-Portal",
      "Globex",
      "umbrella-Shop",
      "UMS",
    ])
  })
})

describe("groupByCustomer", () => {
  it("puts projects under their customers, both by name", () => {
    const hooli = { id: "d", name: "Hooli GmbH" }
    const own = { id: "b", name: "Acme" }
    const projects = [
      { name: "Cloud Audit", customer: hooli },
      { name: "kapok Feedback", customer: own },
      { name: "Vorlage", customer: null },
      { name: "Intern", customer: own },
    ]
    expect(
      groupByCustomer(projects).map((group) => [
        group.customer.name,
        group.projects.map((project) => project.name),
      ]),
    ).toEqual([
      ["Acme", ["Intern", "kapok Feedback"]],
      ["Hooli GmbH", ["Cloud Audit"]],
    ])
  })
})
