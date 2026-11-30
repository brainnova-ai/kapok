import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useUnreadInTitle } from "./useUnreadInTitle"

const count = vi.hoisted(() => ({ value: 0 }))

vi.mock("@/api/generated/notifications/notifications", () => ({
  useGetUnreadNotificationCount: () => ({ data: { count: count.value } }),
}))

describe("useUnreadInTitle", () => {
  beforeEach(() => {
    document.title = "kapok"
  })

  it("puts the unread count in front of the title, and takes it away again", () => {
    count.value = 3
    const { rerender } = renderHook(() => useUnreadInTitle())
    expect(document.title).toBe("(3) kapok")

    count.value = 120
    rerender()
    expect(document.title).toBe("(99+) kapok")

    count.value = 0
    rerender()
    expect(document.title).toBe("kapok")
  })
})
