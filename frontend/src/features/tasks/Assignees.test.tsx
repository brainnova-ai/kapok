import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { UserRef } from "@/api/generated/model"

import { AssigneeAvatars, AssigneePicker } from "./Assignees"

const anna = vi.hoisted(
  (): UserRef => ({ id: "anna", name: "Anna", avatar_url: null }),
)
vi.mock("@/api/generated/users/users", () => ({
  useListUsers: () => ({ data: [anna] }),
}))

describe("AssigneePicker", () => {
  it("keeps the assignees on Escape", () => {
    const onChange = vi.fn()
    render(<AssigneePicker value={[anna]} onChange={onChange} />)
    const input = screen.getByRole("combobox")
    input.focus()

    // Base UI would clear the selection here, and the task would lose everyone.
    fireEvent.keyDown(input, { key: "Escape" })
    expect(onChange).not.toHaveBeenCalled()

    // Other changes still go through: Backspace in the empty field removes the last one.
    fireEvent.keyDown(input, { key: "Backspace" })
    expect(onChange).toHaveBeenCalledWith([], [])
  })
})

describe("AssigneeAvatars", () => {
  const people = ["Anna Alt", "Ben Berg", "Cem Cakir", "Dana Dorn"].map(
    (name): UserRef => ({ id: name, name, avatar_url: null }),
  )

  it("shows up to three people as they are", () => {
    render(<AssigneeAvatars users={people.slice(0, 3)} />)
    for (const initials of ["AA", "BB", "CC"]) {
      expect(screen.getByText(initials)).toBeInTheDocument()
    }
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument()
  })

  it("keeps to three circles with more, all names still in the label", () => {
    render(<AssigneeAvatars users={people} />)
    // Two faces and a count for the other two: never wider than three circles.
    expect(screen.getByText("AA")).toBeInTheDocument()
    expect(screen.getByText("BB")).toBeInTheDocument()
    expect(screen.queryByText("CC")).not.toBeInTheDocument()
    expect(screen.queryByText("DD")).not.toBeInTheDocument()
    expect(screen.getByText("+2")).toBeInTheDocument()
    expect(
      screen.getByLabelText(
        "Zugewiesen an Anna Alt, Ben Berg, Cem Cakir, Dana Dorn",
      ),
    ).toBeInTheDocument()
  })
})
