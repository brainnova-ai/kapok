import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it } from "vitest"

import { SidebarProvider, useSidebar } from "@/components/ui/sidebar"

import { useBellShown } from "./bell"

function useBoth() {
  return {
    sidebar: useBellShown("sidebar"),
    topbar: useBellShown("topbar"),
    toggle: useSidebar().toggleSidebar,
  }
}

function renderBells(defaultOpen: boolean) {
  return renderHook(useBoth, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SidebarProvider defaultOpen={defaultOpen}>{children}</SidebarProvider>
    ),
  })
}

describe("useBellShown", () => {
  it("shows the sidebar's bell while the sidebar is open", () => {
    const { result } = renderBells(true)
    expect(result.current).toMatchObject({ sidebar: true, topbar: false })
  })

  it("switches to the top bar's when the sidebar is collapsed, and back", () => {
    const { result } = renderBells(false)
    expect(result.current).toMatchObject({ sidebar: false, topbar: true })
    act(() => result.current.toggle())
    expect(result.current).toMatchObject({ sidebar: true, topbar: false })
  })
})
