import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { TaskRead } from "@/api/generated/model"

import {
  SelectAllCheckbox,
  SelectTaskCheckbox,
  useTaskSelection,
} from "./selection"

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/lib/shortcuts", () => ({
  useShortcuts: () => undefined,
  focusedTaskRow: () => null,
}))

const tasks = ["a", "b", "c"].map(
  (id) => ({ id, key: `T-${id}`, title: `Task ${id}` }) as TaskRead,
)

function Table({ shown = tasks }: { shown?: TaskRead[] }) {
  const selection = useTaskSelection(shown)
  return (
    <div>
      <SelectAllCheckbox tasks={shown} selection={selection} label="All" />
      {shown.map((task) => (
        <SelectTaskCheckbox key={task.id} task={task} selection={selection} />
      ))}
      <output>{selection.selected.map((task) => task.id).join(",")}</output>
    </div>
  )
}

describe("task selection", () => {
  it("selects single rows", () => {
    render(<Table />)
    fireEvent.click(
      screen.getByRole("checkbox", { name: "„Task b“ auswählen" }),
    )
    expect(screen.getByRole("status").textContent).toBe("b")
  })

  it("selects a whole group from the header", () => {
    render(<Table />)
    fireEvent.click(screen.getByRole("checkbox", { name: "All" }))
    expect(screen.getByRole("status").textContent).toBe("a,b,c")
  })

  it("drops tasks that leave the shown rows, and they don't come back selected", () => {
    const { rerender } = render(<Table />)
    fireEvent.click(screen.getByRole("checkbox", { name: "All" }))
    expect(screen.getByRole("status").textContent).toBe("a,b,c")

    rerender(<Table shown={tasks.filter((task) => task.id !== "b")} />)
    expect(screen.getByRole("status").textContent).toBe("a,c")

    rerender(<Table />)
    expect(screen.getByRole("status").textContent).toBe("a,c")
    expect(
      screen
        .getByRole("checkbox", { name: "„Task b“ auswählen" })
        .getAttribute("aria-checked"),
    ).toBe("false")
  })
})
