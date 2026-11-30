import { describe, expect, it } from "vitest"

import type { TimeEntryRead } from "@/api/generated/model"

import { buildCustomerReport } from "./customerReport"

let next = 0
function entry(fields: {
  project?: string
  task?: string
  parent?: string
  date?: string
  user?: string
  minutes?: number | null
  billable?: boolean
  rate?: number | null
}): TimeEntryRead {
  next += 1
  const project = fields.project ?? "Website"
  const task = fields.task ?? "WEB-1"
  const parent = fields.parent
  return {
    id: `e${next}`,
    project: { id: project, key: "WEB", name: project, color: "teal" },
    customer: { id: "acme", name: "ACME" },
    task: {
      id: task,
      key: task,
      title: `Title ${task}`,
      parent: parent
        ? { id: parent, key: parent, title: `Title ${parent}` }
        : null,
    },
    user: {
      id: fields.user ?? "anna",
      name: fields.user ?? "Anna",
      avatar_url: null,
    },
    work_date: fields.date ?? "2026-09-21",
    duration_minutes: fields.minutes === undefined ? 60 : fields.minutes,
    running: fields.minutes === null,
    started_at: null,
    ended_at: null,
    billable: fields.billable ?? true,
    hourly_rate_cents: fields.rate === undefined ? 10000 : fields.rate,
    note: "",
    archived_at: null,
    created_at: "2026-09-21T10:00:00Z",
    updated_at: "2026-09-21T10:00:00Z",
  } as TimeEntryRead
}

describe("buildCustomerReport", () => {
  it("groups by project and task, sorted, with entries oldest first", () => {
    const report = buildCustomerReport(
      [
        entry({ project: "Website", task: "WEB-10", date: "2026-09-22" }),
        entry({ project: "App", task: "APP-1" }),
        entry({ project: "Website", task: "WEB-2", date: "2026-09-23" }),
        entry({
          project: "Website",
          task: "WEB-10",
          date: "2026-09-21",
          user: "Ben",
        }),
      ],
      "all",
    )
    expect(report.projects.map((p) => p.project.name)).toEqual([
      "App",
      "Website",
    ])
    const website = report.projects[1]
    expect(website?.tasks.map((t) => t.task.key)).toEqual(["WEB-2", "WEB-10"])
    expect(website?.tasks[1]?.entries.map((e) => e.work_date)).toEqual([
      "2026-09-21",
      "2026-09-22",
    ])
  })

  it("puts subtasks right after their parent", () => {
    const report = buildCustomerReport(
      [
        entry({ task: "WEB-2" }),
        entry({ task: "WEB-9", parent: "WEB-1" }),
        entry({ task: "WEB-1" }),
        entry({ task: "WEB-4", parent: "WEB-1" }),
        entry({ task: "WEB-3", parent: "WEB-10" }), // its parent has no time
      ],
      "all",
    )
    expect(report.projects[0]?.tasks.map((t) => t.task.key)).toEqual([
      "WEB-1",
      "WEB-4",
      "WEB-9",
      "WEB-2",
      "WEB-3",
    ])
  })

  it("sums hours and amounts at every level, rounding per entry", () => {
    const report = buildCustomerReport(
      [
        entry({ minutes: 50, rate: 9550 }), // 0,83 h × 95,50 € = 79,265 € → 7927 ct
        entry({ minutes: 50, rate: 9550 }),
        entry({ minutes: 30, billable: false }),
      ],
      "all",
    )
    expect(report.hundredths).toBe(83 + 83 + 50)
    expect(report.billableHundredths).toBe(83 + 83)
    expect(report.amountCents).toBe(2 * 7927)
    expect(report.projects[0]?.tasks[0]?.amountCents).toBe(2 * 7927)
  })

  it("totals add up the rounded lines", () => {
    // Three times 20 min read 0,33 h each: the total says 0,99, not 1,00.
    const report = buildCustomerReport(
      [entry({ minutes: 20 }), entry({ minutes: 20 }), entry({ minutes: 20 })],
      "all",
    )
    expect(report.hundredths).toBe(99)
    expect(report.projects[0]?.hundredths).toBe(99)
  })

  it("filters billable or non-billable time", () => {
    const entries = [
      entry({ minutes: 60 }),
      entry({ minutes: 30, billable: false }),
    ]
    expect(buildCustomerReport(entries, "billable").hundredths).toBe(100)
    const nonBillable = buildCustomerReport(entries, "non_billable")
    expect(nonBillable.hundredths).toBe(50)
    expect(nonBillable.amountCents).toBe(0)
  })

  it("counts billable time without a rate and leaves out running timers", () => {
    const report = buildCustomerReport(
      [entry({ minutes: 45, rate: null }), entry({ minutes: null })],
      "all",
    )
    expect(report.hundredths).toBe(75)
    expect(report.unratedHundredths).toBe(75)
    expect(report.amountCents).toBe(0)
  })

  it("is empty without entries", () => {
    expect(buildCustomerReport([], "all")).toMatchObject({
      hundredths: 0,
      projects: [],
    })
  })
})
