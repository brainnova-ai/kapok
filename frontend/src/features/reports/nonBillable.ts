import type { ProjectEstimate } from "@/api/generated/model"

export interface NonBillableGroup {
  customer: ProjectEstimate["customer"]
  /** The customer's projects with non-billable estimates, in the report's order. */
  projects: ProjectEstimate[]
  estimate: number
  nonBillable: number
}

/** The estimated work on non-billable tasks, per customer and project (only those that
 *  have some), with the customers' sums; the total is over all projects, so its share is
 *  that of all estimated work (minutes). */
export function nonBillableGroups(estimates: ProjectEstimate[]): {
  groups: NonBillableGroup[]
  estimate: number
  nonBillable: number
} {
  const groups = new Map<string, NonBillableGroup>()
  for (const row of estimates) {
    if (row.non_billable_estimate_minutes === 0) continue
    let group = groups.get(row.customer.id)
    if (!group) {
      group = {
        customer: row.customer,
        projects: [],
        estimate: 0,
        nonBillable: 0,
      }
      groups.set(row.customer.id, group)
    }
    group.projects.push(row)
    group.estimate += row.estimate_minutes
    group.nonBillable += row.non_billable_estimate_minutes
  }
  const all = [...groups.values()]
  return {
    groups: all,
    estimate: estimates.reduce((sum, row) => sum + row.estimate_minutes, 0),
    nonBillable: all.reduce((sum, group) => sum + group.nonBillable, 0),
  }
}
