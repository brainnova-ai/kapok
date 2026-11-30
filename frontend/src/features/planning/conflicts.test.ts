import { describe, expect, it } from "vitest"

import type {
  WorkloadConflict,
  WorkloadConflicts,
  WorkloadSuggestion,
} from "@/api/generated/model"
import i18n from "@/i18n"

import {
  appliedText,
  budgetTitle,
  changeText,
  conflictAt,
  conflictCount,
  conflictTitle,
  type Names,
  resultText,
  weekColumns,
} from "./conflicts"

const t = i18n.getFixedT("de")

const names: Names = {
  people: new Map([
    ["anna", { id: "anna", name: "Anna", avatar_url: null }],
    ["ben", { id: "ben", name: "Ben", avatar_url: null }],
  ]),
  tasks: new Map([["t1", { id: "t1", key: "ACME-42", title: "Konzept" }]]),
}

function suggestion(
  overrides: Partial<WorkloadSuggestion>,
): WorkloadSuggestion {
  return {
    move: "postpone",
    task_id: "t1",
    project_id: "acme",
    start_date: "2026-10-27",
    due_date: "2026-10-31",
    new_start_date: "2026-11-03",
    new_due_date: "2026-11-07",
    added_person_id: null,
    removed_person_id: null,
    result: "resolves",
    cells: [],
    budget_months: [],
    patch: { task_ids: ["t1"] },
    ...overrides,
  }
}

function conflict(overrides: Partial<WorkloadConflict>): WorkloadConflict {
  return {
    person_id: "anna",
    week: "2026-10-26",
    minutes: 3120,
    capacity_minutes: 2400,
    overflow_minutes: 720,
    items: [],
    suggestions: [],
    ...overrides,
  }
}

describe("conflict texts", () => {
  it("names the week, the person and the overflow", () => {
    expect(conflictTitle(t, names, conflict({}))).toBe(
      "KW 44 · Anna · 52:00 / 40:00 h (+12:00 h)",
    )
    expect(
      conflictTitle(
        t,
        names,
        conflict({
          person_id: null,
          minutes: 1800,
          capacity_minutes: 1200,
          overflow_minutes: 600,
        }),
      ),
    ).toBe("KW 44 · Nicht zugewiesen · 30:00 h, frei 20:00 h (+10:00 h)")
  })

  it("puts each move in words", () => {
    expect(changeText(t, names, suggestion({}))).toBe(
      "ACME-42 fällig am 07.11. statt 31.10.",
    )
    expect(changeText(t, names, suggestion({ move: "pull_forward" }))).toBe(
      "ACME-42 beginnt am 03.11. statt 27.10.",
    )
    expect(
      changeText(
        t,
        names,
        suggestion({
          move: "hand_over",
          added_person_id: "ben",
          removed_person_id: "anna",
        }),
      ),
    ).toBe("ACME-42 an Ben statt Anna")
    expect(
      changeText(
        t,
        names,
        suggestion({ move: "hand_over", added_person_id: "ben" }),
      ),
    ).toBe("ACME-42 zusätzlich an Ben")
    expect(changeText(t, names, suggestion({ move: "schedule" }))).toBe(
      "ACME-42 fällig am 07.11.",
    )
    expect(
      changeText(
        t,
        names,
        suggestion({
          move: "schedule",
          patch: {
            task_ids: ["t1"],
            start_date: "2026-11-03",
            due_date: "2026-11-07",
          },
        }),
      ),
    ).toBe("ACME-42 beginnt am 03.11., fällig am 07.11.")
    expect(
      changeText(
        t,
        names,
        suggestion({ move: "assign", added_person_id: "ben" }),
      ),
    ).toBe("ACME-42 an Ben")
    expect(appliedText(t, names, suggestion({}))).toBe("ACME-42 verschoben")
  })

  it("shows the result per cell, the conflict's own first, others named once", () => {
    expect(
      resultText(
        t,
        names,
        [
          {
            person_id: "ben",
            week: "2026-10-26",
            minutes: 720,
            capacity_minutes: 2400,
          },
          {
            person_id: "anna",
            week: "2026-10-26",
            minutes: 2400,
            capacity_minutes: 2400,
          },
          {
            person_id: "ben",
            week: "2026-11-02",
            minutes: 480,
            capacity_minutes: 2400,
          },
          {
            person_id: "anna",
            week: "2026-11-02",
            minutes: 2160,
            capacity_minutes: 2400,
          },
          {
            person_id: null,
            week: "2026-10-26",
            minutes: 600,
            capacity_minutes: 900,
          },
        ],
        "anna",
      ),
    ).toBe(
      "KW 44: 40:00 / 40:00 h, KW 45: 36:00 / 40:00 h · Ben KW 44: 12:00 / 40:00 h, KW 45: 8:00 / 40:00 h · KW 44: 10:00 h nicht zugewiesen, 15:00 h frei",
    )
  })

  it("compares a budget's plan with what's left of it", () => {
    expect(
      budgetTitle(t, {
        project_id: "acme",
        period: "monthly",
        month: "2026-10-01",
        planned_minutes: 3120,
        left_minutes: 2400,
      }),
    ).toBe("Budget Oktober 2026: geplant 52:00 h, übrig 40:00 h (+12:00 h)")
    // A used-up budget has nothing left.
    expect(
      budgetTitle(t, {
        project_id: "acme",
        period: "total",
        month: null,
        planned_minutes: 600,
        left_minutes: -120,
      }),
    ).toBe("Budget: geplant 10:00 h, übrig 0:00 h (+10:00 h)")
  })
})

describe("conflicts in the matrix", () => {
  const data: WorkloadConflicts = {
    date_from: "2026-10-26",
    date_to: "2026-11-22",
    today: "2026-10-26",
    conflicts: [
      conflict({
        items: [
          {
            source: "task",
            project_id: "acme",
            task_id: "t1",
            minutes: 600,
            flags: [],
            movable: true,
          },
        ],
      }),
      conflict({ person_id: null }),
    ],
    budgets: [],
    undated: [],
    tasks: [],
  }

  it("counts conflicts and budgets, not undated work", () => {
    expect(conflictCount(data)).toBe(2)
    expect(conflictCount(undefined)).toBe(0)
  })

  it("puts a week into its months when zoomed out", () => {
    expect(weekColumns("2026-10-26", "weeks")).toEqual(["2026-10-26"])
    expect(weekColumns("2026-10-26", "months")).toEqual([
      "2026-10-01",
      "2026-11-01",
    ])
    expect(weekColumns("2026-11-02", "months")).toEqual(["2026-11-01"])
  })

  it("finds the conflict behind a red cell", () => {
    expect(
      conflictAt(data, { personId: "anna", column: "2026-10-26" }, "weeks"),
    ).toBe(data.conflicts[0])
    expect(
      conflictAt(data, { projectId: "acme", column: "2026-11-01" }, "months"),
    ).toBe(data.conflicts[0])
    expect(
      conflictAt(data, { projectId: "web", column: "2026-10-26" }, "weeks"),
    ).toBeUndefined()
    expect(
      conflictAt(data, { personId: "ben", column: "2026-10-26" }, "weeks"),
    ).toBeUndefined()
  })
})
