import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { TaskFilterBar } from "./TaskFilterBar"

vi.mock("@/api/generated/users/users", () => ({
  useListUsers: () => ({
    data: [{ id: "anna", name: "Anna", avatar_url: null }],
  }),
}))

vi.mock("@/api/generated/customers/customers", () => ({
  useListCustomers: () => ({ data: [{ id: "acme", name: "ACME" }] }),
}))
vi.mock("@/api/generated/projects/projects", () => ({
  useListProjects: () => ({
    data: [
      {
        id: "web",
        name: "Website",
        is_template: false,
        customer: { id: "acme", name: "ACME" },
      },
    ],
  }),
}))

describe("TaskFilterBar", () => {
  it("names the customer and project filtered by, and new for me", () => {
    const onChange = vi.fn()
    render(
      <TaskFilterBar
        filters={{ customer: "acme", project: "web", recent: true }}
        onChange={onChange}
        show={{ customer: true, project: true, recent: true }}
      />,
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Filter entfernen: Website" }),
    )
    expect(onChange).toHaveBeenCalledWith({
      customer: "acme",
      project: undefined,
      recent: true,
    })
    expect(
      screen.getByRole("button", { name: "Filter entfernen: ACME" }),
    ).toBeVisible()
    expect(
      screen.getByRole("button", {
        name: "Filter entfernen: Neu für mich (7 Tage)",
      }),
    ).toBeVisible()
  })

  it("shows only the Filter button while nothing is filtered", () => {
    render(<TaskFilterBar filters={{}} onChange={vi.fn()} />)
    expect(screen.getByRole("button", { name: "Filter" })).toBeVisible()
    expect(
      screen.queryByRole("button", { name: /^Filter entfernen/ }),
    ).toBeNull()
  })

  it("shows each active filter as a chip that removes it", () => {
    const onChange = vi.fn()
    render(
      <TaskFilterBar
        filters={{ assignee: "anna", due: "overdue", blocked: true }}
        onChange={onChange}
      />,
    )
    expect(
      screen.getByRole("button", { name: /^Filter \d/ }),
    ).toHaveTextContent("3")
    expect(
      screen.getByRole("button", {
        name: "Filter entfernen: Zugewiesen an Anna",
      }),
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Filter entfernen: Blockiert" }),
    ).toBeVisible()
    fireEvent.click(
      screen.getByRole("button", { name: "Filter entfernen: Überfällig" }),
    )
    expect(onChange).toHaveBeenCalledWith({
      assignee: "anna",
      due: undefined,
      blocked: true,
    })
  })

  it("leaves out chips for filters the page doesn't offer", () => {
    // The board has no status filter.
    render(
      <TaskFilterBar
        filters={{ status: "done" }}
        onChange={vi.fn()}
        show={{ assignee: true }}
      />,
    )
    expect(screen.getByRole("button", { name: "Filter" })).toBeVisible()
  })
})
