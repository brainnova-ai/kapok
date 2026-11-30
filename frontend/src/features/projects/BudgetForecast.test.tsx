import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { addDays } from "@/lib/dates"
import { formatDate, toIsoDate } from "@/lib/format"

import { BudgetForecast } from "./BudgetForecast"
import { type BudgetForecastFields, forecastWarns } from "./forecast"

const WARNING = "Budget wird knapp"

function total(runsOutOn: string | null): BudgetForecastFields {
  return {
    budget_minutes: 6000,
    budget_period: "total",
    budget_month: null,
    budget_runs_out_on: runsOutOn,
    budget_forecast_minutes: null,
  }
}

function monthly(
  forecast: number | null,
  runsOutOn: string | null = null,
): BudgetForecastFields {
  return {
    budget_minutes: 2400,
    budget_period: "monthly",
    budget_month: "2026-10-01",
    budget_runs_out_on: runsOutOn,
    budget_forecast_minutes: forecast,
  }
}

/** The day `days` from today, as the API sends it. */
function inDays(days: number): string {
  return toIsoDate(addDays(new Date(), days))
}

describe("forecastWarns", () => {
  const now = new Date(2026, 9, 15, 12)

  it("warns when a total budget runs out within 14 days", () => {
    expect(forecastWarns(total("2026-10-29"), now)).toBe(true)
    expect(forecastWarns(total("2026-10-30"), now)).toBe(false)
    expect(forecastWarns(total(null), now)).toBe(false)
  })

  it("warns when a monthly budget is forecast to go over", () => {
    expect(forecastWarns(monthly(2401, "2026-10-31"), now)).toBe(true)
    expect(forecastWarns(monthly(2400), now)).toBe(false)
    expect(forecastWarns(monthly(null), now)).toBe(false)
  })
})

describe("BudgetForecast", () => {
  it("says how long a total budget lasts, muted while that's a while", () => {
    const day = inDays(28)
    render(<BudgetForecast project={total(day)} />)
    const note = screen.getByText(
      `Reicht bei aktuellem Tempo bis ca. ${formatDate(day)}`,
    )
    expect(note).toHaveClass("text-muted-foreground")
    expect(screen.queryByLabelText(WARNING)).toBeNull()
  })

  it("turns orange with an icon when it runs out within two weeks", () => {
    const day = inDays(14)
    render(<BudgetForecast project={total(day)} />)
    const note = screen.getByText(
      `Reicht bei aktuellem Tempo bis ca. ${formatDate(day)}`,
    )
    expect(note).not.toHaveClass("text-muted-foreground")
    expect(screen.getByLabelText(WARNING)).toHaveClass("text-cta-hover")
  })

  it("forecasts a monthly budget's month end", () => {
    render(<BudgetForecast project={monthly(1800)} />)
    expect(
      screen.getByText("Voraussichtlich 30:00 h von 40:00 h im Oktober"),
    ).toHaveClass("text-muted-foreground")
    expect(screen.queryByLabelText(WARNING)).toBeNull()
  })

  it("adds the run-out day when the month goes over", () => {
    render(<BudgetForecast project={monthly(3120, "2026-10-24")} />)
    expect(
      screen.getByText(
        "Voraussichtlich 52:00 h von 40:00 h im Oktober, aufgebraucht ca. am 24.10.",
      ),
    ).toBeVisible()
    expect(screen.getByLabelText(WARNING)).toBeVisible()
  })

  it("shows the short form in compact cells, the full sentence for screen readers", () => {
    const day = inDays(28)
    render(<BudgetForecast project={total(day)} compact />)
    expect(
      screen.getByText(`Reicht bis ca. ${formatDate(day)}`),
    ).toHaveAttribute("aria-hidden")
    expect(
      screen.getByText(`Reicht bei aktuellem Tempo bis ca. ${formatDate(day)}`),
    ).toHaveClass("sr-only")

    render(<BudgetForecast project={monthly(3120, "2026-10-24")} compact />)
    expect(screen.getByText("Bis Monatsende ca. 52:00 h")).toBeVisible()
  })

  it("shows nothing without a forecast", () => {
    const { container } = render(
      <>
        <BudgetForecast project={total(null)} />
        <BudgetForecast project={monthly(null)} compact />
      </>,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
