import { describe, expect, it } from "vitest"

import type {
  Workload,
  WorkloadCapacity,
  WorkloadUnit,
} from "@/api/generated/model"

import {
  barParts,
  cellLines,
  collisions,
  keepSameZoom,
  loadLabel,
  loadLevel,
  NOBODY,
  OTHERS,
  peopleOf,
  personFilter,
  planColumns,
  planningSearch,
  planTotals,
  projectFilter,
  projectsOf,
  UNDATED,
  undatedTasks,
  workloadParams,
  zoomOf,
} from "./planning"

function unit(overrides: Partial<WorkloadUnit> = {}): WorkloadUnit {
  return {
    source: "task",
    project_id: "web",
    task_id: "t1",
    person_id: "anna",
    week: "2026-10-19",
    month: "2026-10-01",
    minutes: 60,
    reserved_minutes: null,
    flags: [],
    ...overrides,
  }
}

function capacity(
  personId: string,
  week: string,
  month: string,
  minutes: number,
): WorkloadCapacity {
  return { person_id: personId, week, month, minutes }
}

function workload(overrides: Partial<Workload> = {}): Workload {
  return {
    date_from: "2026-10-12",
    date_to: "2026-12-06",
    today: "2026-10-14",
    people: [],
    projects: [],
    tasks: [],
    units: [],
    capacity: [],
    unassigned_unestimated_count: 0,
    unestimated_tasks: [],
    conflicts: [],
    budgets: [],
    ...overrides,
  }
}

describe("columns", () => {
  it("shows eight weeks from the Monday of the week", () => {
    const weeks = planColumns("weeks", "2026-10-15")
    expect(weeks).toHaveLength(8)
    expect([weeks[0], weeks[7]]).toEqual(["2026-10-12", "2026-11-30"])
    expect(workloadParams("weeks", "2026-10-15")).toEqual({
      date_from: "2026-10-12",
      weeks: 8,
    })
  })

  it("asks for every week that touches the months shown", () => {
    expect(planColumns("months", "2026-10-15")).toEqual([
      "2026-10-01",
      "2026-11-01",
      "2026-12-01",
      "2027-01-01",
      "2027-02-01",
    ])
    // From the Monday before 1 October to the end of February (a Sunday).
    expect(workloadParams("months", "2026-10-15")).toEqual({
      date_from: "2026-09-28",
      weeks: 22,
    })
  })
})

describe("planTotals", () => {
  // A week from Monday 30 November: one day in November, four in December.
  const plan = workload({
    units: [
      unit({ week: "2026-11-30", month: "2026-11-01", minutes: 100 }),
      unit({ week: "2026-11-30", month: "2026-12-01", minutes: 400 }),
      unit({ week: "2026-12-07", month: "2026-12-01", minutes: 300 }),
      unit({ week: null, month: null, minutes: 50 }),
      unit({ person_id: null, project_id: "intra", minutes: 30 }),
    ],
    capacity: [
      capacity("anna", "2026-11-30", "2026-11-01", 480),
      capacity("anna", "2026-11-30", "2026-12-01", 1920),
    ],
  })

  it("adds the parts of a week split by a month border", () => {
    const weeks = planTotals(plan, "weeks")
    expect(weeks.person("anna", "2026-11-30")).toBe(500)
    expect(weeks.capacity("anna", "2026-11-30")).toBe(2400)
    expect(weeks.person("anna", UNDATED)).toBe(50)
  })

  it("adds the weeks of a month, each part in its own month", () => {
    const months = planTotals(plan, "months")
    expect(months.person("anna", "2026-11-01")).toBe(100)
    expect(months.person("anna", "2026-12-01")).toBe(700)
    expect(months.capacity("anna", "2026-12-01")).toBe(1920)
    expect(months.teamCapacity("2026-11-01")).toBe(480)
  })

  it("counts nobody's work for the project and the team", () => {
    const weeks = planTotals(plan, "weeks")
    expect(weeks.person(NOBODY, "2026-10-19")).toBe(30)
    expect(weeks.project("intra", "2026-10-19")).toBe(30)
    expect(weeks.personProject(NOBODY, "intra", "2026-10-19")).toBe(30)
    expect(weeks.demand("2026-10-19")).toBe(30)
  })
})

describe("a cell's level and label", () => {
  it("reads planned against capacity", () => {
    expect(loadLabel(1920, 2400)).toBe("32:00 / 40:00 h")
    expect(loadLabel(0, 0)).toBe("0:00 / 0:00 h")
  })

  it("turns orange from 80 % and red above 100 %", () => {
    expect(loadLevel(1900, 2400)).toBe("ok")
    expect(loadLevel(1920, 2400)).toBe("near")
    expect(loadLevel(2400, 2400)).toBe("near")
    expect(loadLevel(2401, 2400)).toBe("over")
  })

  it("is fine with nothing planned, even without capacity", () => {
    expect(loadLevel(0, 0)).toBe("ok")
    expect(loadLevel(30, 0)).toBe("over")
  })
})

describe("barParts", () => {
  const colors = new Map([
    ["web", "teal" as const],
    ["intra", "orange" as const],
  ])

  it("stacks the projects in the row's order, reservations hatched after tasks", () => {
    const parts = barParts(
      [
        unit({ project_id: "intra", minutes: 120 }),
        unit({ minutes: 60 }),
        unit({ source: "reservation", task_id: null, minutes: 30 }),
      ],
      ["web", "intra"],
      colors,
    )
    expect(
      parts.map(({ color, minutes, reserved }) => [color, minutes, reserved]),
    ).toEqual([
      ["teal", 60, false],
      ["teal", 30, true],
      ["orange", 120, false],
    ])
  })

  it("puts projects beyond the first six into one grey part", () => {
    const order = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]
    const parts = barParts(
      order.map((project) => unit({ project_id: project, minutes: 10 })),
      order,
      new Map(order.map((project) => [project, "blue" as const])),
    )
    expect(parts).toHaveLength(7)
    expect(parts.at(-1)).toMatchObject({
      key: `${OTHERS}|task`,
      color: null,
      minutes: 20,
    })
  })
})

describe("rows", () => {
  const units = [
    unit({ project_id: "intra", minutes: 30 }),
    unit({ project_id: "web", minutes: 90 }),
    unit({ project_id: "web", person_id: null, minutes: 200 }),
    unit({ project_id: "web", person_id: "ben", minutes: 90 }),
  ]

  it("orders a person's projects by their minutes", () => {
    expect(projectsOf(units, "anna", ["intra", "web"])).toEqual([
      "web",
      "intra",
    ])
  })

  it("orders a project's people by minutes, then by name", () => {
    expect(peopleOf(units, "web", ["anna", "ben"])).toEqual([
      NOBODY,
      "anna",
      "ben",
    ])
  })
})

describe("collisions", () => {
  const plan = workload({
    units: [
      unit({ minutes: 1800 }),
      unit({ project_id: "intra", task_id: "t2", minutes: 900 }),
      unit({ person_id: "ben", minutes: 600 }),
      unit({ person_id: null, minutes: 5000 }),
    ],
    capacity: [
      capacity("anna", "2026-10-19", "2026-10-01", 2400),
      capacity("ben", "2026-10-19", "2026-10-01", 2400),
    ],
  })

  it("names the overloaded people and their other projects", () => {
    const totals = planTotals(plan, "weeks")
    expect(
      collisions(plan.units, totals, "weeks", "web", "2026-10-19"),
    ).toEqual([
      {
        personId: "anna",
        load: 2700,
        capacity: 2400,
        otherProjectIds: ["intra"],
      },
    ])
    expect(
      collisions(plan.units, totals, "weeks", "web", "2026-10-26"),
    ).toEqual([])
  })
})

describe("cellLines", () => {
  it("adds up a task's weeks and lists reservations with what the tasks fill", () => {
    const lines = cellLines([
      unit({ minutes: 60, flags: ["paused"] }),
      unit({ week: "2026-10-26", minutes: 30, flags: ["paused", "overdue"] }),
      unit({ task_id: "t2", minutes: 200 }),
      unit({ minutes: 45, flags: ["projected_repeat"] }),
      unit({
        source: "reservation",
        task_id: null,
        minutes: 600,
        reserved_minutes: 960,
      }),
    ])
    expect(lines).toEqual([
      expect.objectContaining({ taskId: "t2", minutes: 200 }),
      expect.objectContaining({
        taskId: "t1",
        minutes: 90,
        flags: ["paused", "overdue"],
      }),
      expect.objectContaining({
        taskId: "t1",
        minutes: 45,
        flags: ["projected_repeat"],
      }),
      {
        kind: "reservation",
        projectId: "web",
        personId: "anna",
        reserved: 960,
        covered: 360,
      },
    ])
  })
})

describe("undatedTasks", () => {
  it("adds up each undated task's minutes over its people, most first", () => {
    const plan = workload({
      units: [
        unit({ task_id: "t1", week: null, month: null, minutes: 60 }),
        unit({
          task_id: "t1",
          person_id: "ben",
          week: null,
          month: null,
          minutes: 60,
        }),
        unit({ task_id: "t2", week: null, month: null, minutes: 300 }),
        unit({ task_id: "t3", minutes: 600 }), // dated
      ],
    })
    expect(undatedTasks(plan)).toEqual([
      { taskId: "t2", minutes: 300 },
      { taskId: "t1", minutes: 120 },
    ])
  })
})

describe("zoom", () => {
  it("keeps the last plan while the next loads, only in the same zoom", () => {
    const weeks = workload({ date_from: "2026-10-12", date_to: "2026-12-06" })
    // Every week touching October to February.
    const months = workload({ date_from: "2026-09-28", date_to: "2027-02-28" })
    expect([zoomOf(weeks), zoomOf(months)]).toEqual(["weeks", "months"])
    expect(keepSameZoom("weeks")(weeks)).toBe(weeks)
    expect(keepSameZoom("months")(months)).toBe(months)
    expect(keepSameZoom("months")(weeks)).toBeUndefined()
    expect(keepSameZoom("weeks")(months)).toBeUndefined()
    expect(keepSameZoom("weeks")(undefined)).toBeUndefined()
  })
})

describe("filters", () => {
  it("reads the project keys from the URL", () => {
    const plan = workload({
      projects: [
        {
          id: "web",
          key: "WEB",
          name: "Website",
          color: "teal",
          is_template: false,
          customer: null,
        },
      ],
    })
    expect(projectFilter(plan, undefined)).toBeNull()
    expect(projectFilter(plan, "WEB,GONE")).toEqual(new Set(["web"]))
    // Only unknown keys (the last open task closed, a pasted link): all projects.
    expect(projectFilter(plan, "GONE")).toBeNull()
    expect(projectFilter(undefined, "WEB")).toBeNull()
  })

  it("reads the person from the URL if they're in the plan", () => {
    const plan = workload({
      people: [
        {
          user: { id: "anna", name: "Anna", avatar_url: null },
          has_schedule: true,
          unestimated_count: 0,
        },
      ],
    })
    expect(personFilter(plan, "anna")).toBe("anna")
    // Someone deactivated, or an id that doesn't exist: everyone.
    expect(personFilter(plan, "gone")).toBeUndefined()
    expect(personFilter(plan, undefined)).toBeUndefined()
  })

  it("drops invalid values from a pasted URL", () => {
    expect(
      planningSearch.parse({
        axis: "tables",
        zoom: "months",
        from: "soon",
        project: "web",
      }),
    ).toEqual({ zoom: "months" })
  })
})
