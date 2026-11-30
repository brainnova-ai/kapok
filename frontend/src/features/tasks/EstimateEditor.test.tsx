import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { TaskRead } from "@/api/generated/model"

import { EstimateMenu } from "./EstimateEditor"

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
const mutations = vi.hoisted(() => ({ updateTask: vi.fn() }))
vi.mock("./useTaskMutations", () => ({ useTaskMutations: () => mutations }))

const task = {
  id: "t1",
  key: "WEB-2",
  title: "Unter 2",
  parent: { id: "p1", key: "WEB-1", title: "Oberaufgabe" },
  project: { is_template: false },
  estimate_minutes: 60,
  estimate_total_minutes: 60,
  logged_total_minutes: 0,
  subtask_estimate_minutes: 0,
} as unknown as TaskRead
// 2 h, of which the other subtask takes 1 h: 1 h is left for this one.
const parent = {
  id: "p1",
  parent: null,
  project: { is_template: false },
  estimate_minutes: 120,
  subtask_estimate_minutes: 120,
} as unknown as TaskRead

function openField(): HTMLInputElement {
  render(<EstimateMenu task={task} parent={parent} />)
  fireEvent.click(screen.getByRole("button", { name: "Schätzung ändern" }))
  return screen.getByLabelText("Schätzung") as HTMLInputElement
}

function clickOutside() {
  fireEvent.pointerDown(document.body)
  fireEvent.mouseDown(document.body)
  fireEvent.click(document.body)
}

describe("EstimateMenu", () => {
  beforeEach(() => {
    mutations.updateTask.mockReset().mockResolvedValue(task)
    vi.mocked(toast.error).mockReset()
  })

  it("shows why Enter can't save and keeps the field open", () => {
    const field = openField()

    fireEvent.change(field, { target: { value: "3" } })
    fireEvent.keyDown(field, { key: "Enter" })

    expect(
      screen.getByText(/Die Unteraufgaben hätten zusammen mehr Stunden/),
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Schätzung")).toBe(field)
    expect(mutations.updateTask).not.toHaveBeenCalled()
  })

  it("drops what can't be saved on a click outside, after the field showed why", async () => {
    const field = openField()
    fireEvent.change(field, { target: { value: "3" } })
    fireEvent.keyDown(field, { key: "Enter" })

    clickOutside()

    // Gone once it has faded out.
    await waitFor(() => expect(screen.queryByLabelText("Schätzung")).toBeNull())
    expect(toast.error).not.toHaveBeenCalled()
    expect(mutations.updateTask).not.toHaveBeenCalled()
    // Opened again, it shows the saved estimate.
    fireEvent.click(screen.getByRole("button", { name: "Schätzung ändern" }))
    expect(screen.getByLabelText("Schätzung")).toHaveValue("1:00")
  })

  it("says why in a toast when a click outside drops a text the field didn't check yet", async () => {
    const field = openField()
    fireEvent.change(field, { target: { value: "zwei" } })

    clickOutside()

    // Gone once it has faded out.
    await waitFor(() => expect(screen.queryByLabelText("Schätzung")).toBeNull())
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Gib eine Dauer ein, z. B. 4, 1:30 oder 45m.",
    )
    expect(mutations.updateTask).not.toHaveBeenCalled()
  })

  it("saves a valid estimate on a click outside", () => {
    const field = openField()
    fireEvent.change(field, { target: { value: "0:30" } })

    clickOutside()

    expect(mutations.updateTask).toHaveBeenCalledExactlyOnceWith("t1", {
      estimate_minutes: 30,
    })
  })
})
