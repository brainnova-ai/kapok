import { act, renderHook } from "@testing-library/react"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { TaskRead } from "@/api/generated/model"

import { useArchiveTask } from "./ArchiveTaskButton"

const updateTask = vi.fn()
vi.mock("./useTaskMutations", () => ({
  useTaskMutations: () => ({ updateTask }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }))

const task = { id: "task-1", title: "Angebot schreiben" } as TaskRead

describe("useArchiveTask", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    updateTask.mockImplementation((_id: string, data: { archived: boolean }) =>
      Promise.resolve({ ...task, archived_at: data.archived ? "now" : null }),
    )
  })

  it("archives and undoes from the toast", async () => {
    const { result } = renderHook(() => useArchiveTask())
    await act(() => result.current.archive(task))
    expect(updateTask).toHaveBeenCalledWith("task-1", { archived: true })

    // The toast's undo action restores the task.
    const options = vi.mocked(toast.success).mock.calls[0]?.[1] as unknown as {
      action: { onClick: () => void }
    }
    await act(async () => options.action.onClick())
    expect(updateTask).toHaveBeenLastCalledWith("task-1", { archived: false })
  })

  it("shows no toast when the change fails", async () => {
    updateTask.mockResolvedValue(undefined)
    const { result } = renderHook(() => useArchiveTask())
    await act(() => result.current.archive(task))
    expect(toast.success).not.toHaveBeenCalled()
  })
})
