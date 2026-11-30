import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { TaskStatus, WorkloadForecast } from "@/api/generated/model"
import { getGetWorkloadForecastQueryKey } from "@/api/generated/workload/workload"

import { RiskIndicator } from "./RiskIndicator"

const forecast: WorkloadForecast = {
  today: "2026-10-15",
  until: "2027-10-15",
  at_risk: [
    {
      task: { id: "late", key: "WEB-1", title: "Konzept" },
      due_date: "2026-10-30",
      finishes_on: "2026-11-07",
    },
    {
      task: { id: "never", key: "WEB-2", title: "Umsetzung" },
      due_date: "2026-10-30",
      finishes_on: null,
    },
  ],
  projects: [],
}

function renderIndicator(id: string, status: TaskStatus = "in_progress") {
  const queryClient = new QueryClient()
  // The forecast is fresh: no request.
  queryClient.setQueryData(getGetWorkloadForecastQueryKey(), forecast)
  return render(
    <QueryClientProvider client={queryClient}>
      <RiskIndicator task={{ id, status }} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(2026, 9, 15, 12))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("RiskIndicator", () => {
  it("marks a task at risk with an orange icon and its expected finish", async () => {
    renderIndicator("late")
    const text =
      "Wird voraussichtlich nicht bis zur Fälligkeit fertig (ca. 07.11.)"
    const icon = screen.getByRole("img", { name: text })
    expect(icon).toHaveClass("text-cta-hover")

    fireEvent.focus(icon)
    expect(await screen.findByText(text, {}, { timeout: 2000 })).toBeVisible()
  })

  it("says so when it isn't done within the forecast", () => {
    renderIndicator("never")
    expect(
      screen.getByRole("img", {
        name: "Wird voraussichtlich nicht bis zur Fälligkeit fertig (erst nach dem 15.10.2027)",
      }),
    ).toBeInTheDocument()
  })

  it("shows nothing for other tasks and finished ones", () => {
    const { container } = renderIndicator("on-time")
    expect(container).toBeEmptyDOMElement()
    const done = renderIndicator("late", "done")
    expect(done.container).toBeEmptyDOMElement()
  })
})
