import { fireEvent, render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import type { TaskTime } from "@/api/generated/model"

import { TaskTimeRows } from "./TaskTimeTable"

// The rows link to the task page; a plain element avoids setting up a router.
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
  }: {
    children: ReactNode
    className?: string
  }) => <span className={className}>{children}</span>,
}))

const anna = { id: "u1", name: "Anna Schmidt", avatar_url: null }
const ben = { id: "u2", name: "Ben Meyer", avatar_url: null }

function task(overrides: Partial<TaskTime> = {}): TaskTime {
  return {
    total_minutes: 135,
    billable_minutes: 135,
    billable_value_cents: 22500,
    unrated_billable_minutes: 0,
    cost_cents: null,
    uncosted_minutes: null,
    task: { id: "t1", key: "WEB-1", title: "Build", parent: null },
    project: {
      id: "p1",
      key: "WEB",
      name: "Website",
      color: "teal",
      is_template: false,
    },
    customer: { id: "c1", name: "ACME" },
    status: "in_progress",
    estimate_total_minutes: 240,
    logged_total_minutes: 255,
    last_work_date: "2026-09-28",
    people: [
      { user: anna, total_minutes: 90 },
      { user: ben, total_minutes: 45 },
    ],
    ...overrides,
  }
}

describe("TaskTimeRows", () => {
  it("shows the task with its project, people, hours, estimate and last day", () => {
    render(<TaskTimeRows tasks={[task()]} />)

    const [, row] = screen.getAllByRole("row")
    const cells = within(row as HTMLElement)
    expect(cells.getByText("Build")).toBeTruthy()
    expect(cells.getByText("WEB-1")).toBeTruthy()
    expect(cells.getByText("In Arbeit")).toBeTruthy() // the status, for screen readers
    expect(cells.getByText("Website")).toBeTruthy()
    expect(cells.getByText("· ACME")).toBeTruthy() // tells same-named projects apart
    expect(
      cells.getByRole("button", {
        name: "Anna Schmidt: 1:30 h, Ben Meyer: 0:45 h",
      }),
    ).toBeTruthy()
    expect(cells.getAllByText("2:15 h")).toHaveLength(2) // hours and billable
    expect(cells.getByText("4:15 h von 4:00 h")).toBeTruthy()
    expect(cells.getByText("28.09.2026")).toBeTruthy()
  })

  it("names a subtask's parent and leaves out a missing estimate", () => {
    render(
      <TaskTimeRows
        tasks={[
          task({
            task: {
              id: "t2",
              key: "WEB-3",
              title: "Header",
              parent: { id: "t1", key: "WEB-1", title: "Build" },
            },
            estimate_total_minutes: null,
          }),
        ]}
      />,
    )

    expect(screen.getByText("Build ›")).toBeTruthy()
    expect(screen.getByText("Header")).toBeTruthy()
    expect(screen.getByText("keine Schätzung")).toBeTruthy()
  })

  it("lists each person's hours when the avatars are clicked (no hover on phones)", async () => {
    render(<TaskTimeRows tasks={[task()]} />)

    fireEvent.click(screen.getByRole("button", { name: /Anna Schmidt/ }))

    expect(await screen.findByText("1:30 h")).toBeTruthy()
    expect(screen.getByText("0:45 h")).toBeTruthy()
  })

  it("shows the first 100 tasks until asked for all", () => {
    const tasks = Array.from({ length: 101 }, (_, index) =>
      task({
        task: {
          id: `t${index}`,
          key: `WEB-${index}`,
          title: "Build",
          parent: null,
        },
      }),
    )
    const { container } = render(<TaskTimeRows tasks={tasks} />)
    // Counted directly: getAllByRole over 100 rows takes seconds in a busy test run.
    const rows = () => container.querySelectorAll("tr").length
    expect(rows()).toBe(1 + 100)

    fireEvent.click(screen.getByText("Alle 101 Aufgaben anzeigen"))

    expect(rows()).toBe(1 + 101)
    expect(screen.queryByText("Alle 101 Aufgaben anzeigen")).toBeNull()
  })

  it("leaves the cost and margin columns to the other tabs", () => {
    // They don't fit next to the estimate; the projects and customers tabs have them.
    render(
      <TaskTimeRows
        tasks={[task({ cost_cents: 9000, uncosted_minutes: 0 })]}
      />,
    )
    expect(screen.queryByText("Kosten")).toBeNull()
  })
})
