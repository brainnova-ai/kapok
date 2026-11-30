import { render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import type {
  EstimateAccuracy,
  EstimateAccuracyReport,
} from "@/api/generated/model"

import { EstimateAccuracyCard } from "./EstimateAccuracyCard"

// The project names link to the project page; a plain element avoids setting up a router.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))

let data: EstimateAccuracyReport
vi.mock("@/api/generated/reports/reports", () => ({
  useGetEstimateAccuracyReport: () => ({ isSuccess: true, data }),
}))

const params = { date_from: "2026-09-01", date_to: "2026-09-30" }

function accuracy(
  median_ratio: number,
  task_count: number,
  unlogged_count = 0,
): EstimateAccuracy {
  return { median_ratio, task_count, unlogged_count }
}

const anna = { id: "u1", name: "Anna Schmidt", avatar_url: null }
const website = {
  id: "p1",
  key: "WEB",
  name: "Website",
  color: "teal" as const,
  is_template: false,
}

function rowOf(text: string) {
  const row = screen.getByText(text).closest("tr")
  if (!row) throw new Error(`no row for ${text}`)
  return within(row)
}

describe("EstimateAccuracyCard", () => {
  it("sums up the median and the number of tasks", () => {
    data = {
      overall: accuracy(1.3, 14),
      by_user: [{ ...accuracy(1.25, 9), user: anna }],
      by_project: [
        {
          ...accuracy(0.8, 14),
          project: website,
          customer: { id: "c1", name: "ACME" },
        },
      ],
    }
    render(<EstimateAccuracyCard params={params} />)

    expect(
      screen.getByText(
        "Erledigte Aufgaben dauern im Median 1,3× so lang wie geschätzt (14 Aufgaben)",
      ),
    ).toBeInTheDocument()
    const person = rowOf("Anna Schmidt")
    expect(person.getByText("1,3×")).toBeInTheDocument()
    expect(person.getByText("9")).toBeInTheDocument()
    const project = rowOf("Website")
    expect(project.getByText("0,8×")).toBeInTheDocument()
    expect(project.getByText("14")).toBeInTheDocument()
    expect(screen.queryByText(/ohne erfasste Zeit/)).not.toBeInTheDocument()
  })

  it("says one task in the singular", () => {
    data = {
      overall: accuracy(2, 1),
      by_user: [],
      by_project: [
        {
          ...accuracy(2, 1),
          project: website,
          customer: { id: "c1", name: "ACME" },
        },
      ],
    }
    render(<EstimateAccuracyCard params={params} />)

    expect(
      screen.getByText(
        "Erledigte Aufgaben dauern im Median 2,0× so lang wie geschätzt (1 Aufgabe)",
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText("Diese Aufgaben sind niemandem zugewiesen."),
    ).toBeInTheDocument()
  })

  it("points out tasks without logged time", () => {
    data = {
      overall: accuracy(1.5, 4, 2),
      by_user: [{ ...accuracy(1.5, 4, 2), user: anna }],
      by_project: [],
    }
    render(<EstimateAccuracyCard params={params} />)

    expect(
      screen.getByText("Davon 2 ohne erfasste Zeit (zählen mit 0,0×)"),
    ).toBeInTheDocument()
    expect(rowOf("Anna Schmidt").getByText("2 ohne Zeit")).toBeInTheDocument()
  })

  it("has an empty state", () => {
    data = { overall: null, by_user: [], by_project: [] }
    render(<EstimateAccuracyCard params={params} />)

    expect(
      screen.getByText("Keine erledigten Aufgaben mit Schätzung"),
    ).toBeInTheDocument()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })
})
