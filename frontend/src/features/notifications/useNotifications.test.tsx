import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { NotificationRead } from "@/api/generated/model"

import { readByViewing, useReadWhileViewing } from "./useNotifications"

const mutate = vi.fn()
let unread: NotificationRead[] = []
vi.mock("@/api/generated/notifications/notifications", () => ({
  useListNotifications: () => ({ data: unread }),
  useReadNotifications: () => ({ mutate }),
}))

function notification(fields: Partial<NotificationRead>): NotificationRead {
  return {
    id: crypto.randomUUID(),
    kind: "comment",
    project: { id: "p1" },
    task: null,
    comment: null,
    read_at: null,
    ...fields,
  } as NotificationRead
}

const onTask = (kind: NotificationRead["kind"]) =>
  notification({ kind, task: { id: "t1" } as NotificationRead["task"] })
const inChat = notification({
  comment: { id: "c1" } as NotificationRead["comment"],
})

describe("readByViewing", () => {
  it("reads a task's news, not its reminders", () => {
    const task = { taskId: "t1" }
    expect(readByViewing(onTask("comment"), task)).toBe(true)
    expect(readByViewing(onTask("status"), task)).toBe(true)
    expect(readByViewing(onTask("due_soon"), task)).toBe(false)
    expect(readByViewing(onTask("overdue"), task)).toBe(false)
    expect(readByViewing(onTask("comment"), { taskId: "t2" })).toBe(false)
  })

  it("reads the project chat's messages, not its budget", () => {
    const chat = { projectId: "p1" }
    expect(readByViewing(inChat, chat)).toBe(true)
    expect(readByViewing(notification({ kind: "budget" }), chat)).toBe(false)
    expect(readByViewing(onTask("comment"), chat)).toBe(false)
  })
})

describe("useReadWhileViewing", () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  )

  beforeEach(() => {
    mutate.mockClear()
    unread = []
  })

  it("reads the open task's notifications when there are some", () => {
    unread = [onTask("mention")]
    renderHook(() => useReadWhileViewing({ taskId: "t1" }), { wrapper })
    expect(mutate).toHaveBeenCalledWith(
      { params: { task_id: "t1" } },
      expect.anything(),
    )
  })

  it("sends each notification once, even before the list reloads", () => {
    unread = [onTask("mention")]
    const { rerender } = renderHook(
      () => useReadWhileViewing({ taskId: "t1" }),
      { wrapper },
    )
    unread = [...unread]
    rerender()
    expect(mutate).toHaveBeenCalledTimes(1)
  })

  it("asks nothing when only reminders or other places are unread", () => {
    unread = [onTask("overdue"), inChat]
    renderHook(() => useReadWhileViewing({ taskId: "t1" }), { wrapper })
    expect(mutate).not.toHaveBeenCalled()
  })

  it("reads nothing while the tab is in the background", () => {
    unread = [inChat]
    const state = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    renderHook(() => useReadWhileViewing({ projectId: "p1" }), { wrapper })
    expect(mutate).not.toHaveBeenCalled()
    state.mockRestore()
  })
})
