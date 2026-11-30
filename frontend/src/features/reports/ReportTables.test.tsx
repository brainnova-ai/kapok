import { fireEvent, render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { TimeReport, TimeTotals } from "@/api/generated/model"

import { CustomerTable, PersonWeekTable } from "./ReportTables"

// The tables link to other pages; a plain element avoids setting up a router.
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
  }: {
    children: ReactNode
    className?: string
  }) => <span className={className}>{children}</span>,
}))

// The customer table asks who is signed in and which months are invoiced.
vi.mock("@/api/generated/users/users", () => ({
  useGetMe: () => ({ data: undefined }),
}))
vi.mock("@/api/generated/billing/billing", () => ({
  useListBilledPeriods: () => ({ data: [] }),
}))

function totals(overrides: Partial<TimeTotals> = {}): TimeTotals {
  return {
    total_minutes: 600,
    billable_minutes: 480,
    billable_value_cents: 76000,
    unrated_billable_minutes: 0,
    cost_cents: 40000,
    uncosted_minutes: 0,
    ...overrides,
  }
}

function report(overrides: Partial<TimeReport> = {}): TimeReport {
  return {
    totals: totals(),
    by_customer: [],
    by_project: [],
    by_user: [],
    by_user_week: [],
    estimates: [],
    ...overrides,
  }
}

const anna = { id: "u1", name: "Anna Schmidt", avatar_url: null }

function personReport(rowOverrides: Partial<TimeTotals> = {}) {
  return report({
    totals: totals(rowOverrides),
    by_user: [{ ...totals(rowOverrides), user: anna }],
    by_user_week: [
      {
        user_id: anna.id,
        week_start: "2026-09-21",
        total_minutes: 600,
        billable_minutes: 480,
      },
    ],
  })
}

function rowOf(text: string) {
  const row = screen.getByText(text).closest("tr")
  if (!row) throw new Error(`no row for ${text}`)
  return within(row)
}

describe("PersonWeekTable", () => {
  it("shows cost and margin per person for admins", () => {
    render(<PersonWeekTable report={personReport()} />)

    for (const name of ["Kosten", "Marge", "Marge %"]) {
      expect(screen.getByRole("columnheader", { name })).toBeInTheDocument()
    }
    const row = rowOf("Anna Schmidt")
    expect(row.getByText("400,00 €")).toBeInTheDocument()
    expect(row.getByText("360,00 €")).toBeInTheDocument()
  })

  it("leaves cost and margin out for members", () => {
    render(
      <PersonWeekTable
        report={personReport({ cost_cents: null, uncosted_minutes: null })}
      />,
    )

    expect(screen.getByRole("columnheader", { name: "Wert" })).toBeVisible()
    expect(screen.queryByRole("columnheader", { name: "Kosten" })).toBeNull()
    expect(screen.queryByRole("columnheader", { name: "Marge" })).toBeNull()
  })

  it("marks a person's margin that leaves hours out", () => {
    render(<PersonWeekTable report={personReport({ uncosted_minutes: 120 })} />)

    expect(
      rowOf("Anna Schmidt").getByRole("img", {
        name: "Marge unvollständig: 2:00 h ohne internen Stundensatz",
      }),
    ).toBeInTheDocument()
  })
})

describe("CustomerTable", () => {
  const acme = { id: "c1", name: "ACME" }
  const globex = { id: "c2", name: "Globex" }

  it("marks only the rows whose margin leaves hours out", () => {
    render(
      <CustomerTable
        report={report({
          by_customer: [
            {
              ...totals({ uncosted_minutes: 90, unrated_billable_minutes: 45 }),
              customer: acme,
            },
            { ...totals(), customer: globex },
          ],
        })}
        billing={null}
      />,
    )

    expect(
      rowOf("ACME").getByRole("img", {
        name: "Marge unvollständig: 1:30 h ohne internen Stundensatz, 0:45 h abrechenbar, aber ohne Stundensatz",
      }),
    ).toBeInTheDocument()
    expect(rowOf("Globex").queryByRole("img")).toBeNull()
  })

  it("shows a loss in red", () => {
    render(
      <CustomerTable
        report={report({
          by_customer: [
            {
              ...totals({ billable_value_cents: 10000, cost_cents: 13000 }),
              customer: acme,
            },
            { ...totals(), customer: globex },
          ],
        })}
        billing={null}
      />,
    )

    expect(screen.getByText("-30,00 €").closest("td")).toHaveClass(
      "text-destructive",
    )
    expect(screen.getByText("360,00 €").closest("td")).not.toHaveClass(
      "text-destructive",
    )
  })

  describe("sorting", () => {
    beforeEach(() => localStorage.clear())

    const rows = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.querySelector("td")?.textContent)

    it("sorts by a column on click, up then down", () => {
      render(
        <CustomerTable
          report={report({
            by_customer: [
              { ...totals({ total_minutes: 600 }), customer: acme },
              { ...totals({ total_minutes: 120 }), customer: globex },
            ],
          })}
          billing={null}
        />,
      )
      const hours = screen.getByRole("button", { name: "Stunden" })

      fireEvent.click(hours)
      expect(rows()).toEqual(["Globex", "ACME"])
      fireEvent.click(hours)
      expect(rows()).toEqual(["ACME", "Globex"])
      fireEvent.click(screen.getByRole("button", { name: "Kunde" }))
      fireEvent.click(screen.getByRole("button", { name: "Kunde" }))
      expect(rows()).toEqual(["Globex", "ACME"])
    })
  })
})
