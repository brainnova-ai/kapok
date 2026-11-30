import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import type { ProjectRead } from "@/api/generated/model"

import { ProjectBudget } from "./ProjectBudget"

function renderBudget(used: number, budget: number | null = 3000) {
  const project = {
    is_template: false,
    budget_minutes: budget,
    budget_period: "total",
    budget_month: null,
    budget_used_minutes: used,
    budget_used_value_cents: 0,
    budget_runs_out_on: null,
    budget_forecast_minutes: null,
  } as unknown as ProjectRead
  return render(<ProjectBudget project={project} />)
}

describe("ProjectBudget", () => {
  it("is only the ring while all is well, the numbers in its label", () => {
    renderBudget(720)
    const ring = screen.getByRole("button", {
      name: "Budget: 24 % genutzt, noch 38:00 h",
    })
    expect(ring).not.toHaveTextContent("noch 38:00 h")
  })

  it("says what's wrong next to the ring from 80 % on", () => {
    renderBudget(2500)
    expect(screen.getByRole("button")).toHaveTextContent("noch 8:20 h")
  })

  it("says by how much it's over", () => {
    renderBudget(6095)
    expect(
      screen.getByRole("button", {
        name: "Budget: 203 % genutzt, um 51:35 h überschritten",
      }),
    ).toHaveTextContent("um 51:35 h überschritten")
  })

  it("shows nothing without a budget", () => {
    const { container } = renderBudget(720, null)
    expect(container).toBeEmptyDOMElement()
  })
})
