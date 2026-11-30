import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { dispatchShortcut, shortcutFor, useShortcuts } from "./shortcuts"

function press(key: string, init: KeyboardEventInit = {}, target?: Element) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  if (target) {
    if (!target.isConnected) document.body.append(target)
    Object.defineProperty(event, "target", { value: target })
  }
  return event
}

describe("shortcutFor", () => {
  afterEach(() => {
    document.body.innerHTML = ""
  })

  it("passes plain keys and ?", () => {
    expect(shortcutFor(press("c"))).toBe("c")
    expect(shortcutFor(press("?", { shiftKey: true }))).toBe("?")
  })

  it("ignores key combinations", () => {
    expect(shortcutFor(press("c", { ctrlKey: true }))).toBeNull()
    expect(shortcutFor(press("k", { metaKey: true }))).toBeNull()
    expect(shortcutFor(press("t", { altKey: true }))).toBeNull()
  })

  it("ignores typing in fields and the editor", () => {
    expect(shortcutFor(press("c", {}, document.createElement("input")))).toBe(
      null,
    )
    const editor = document.createElement("div")
    editor.setAttribute("contenteditable", "true")
    const paragraph = document.createElement("p")
    editor.append(paragraph)
    document.body.append(editor)
    expect(shortcutFor(press("c", {}, paragraph))).toBeNull()
  })

  it("leaves the keys to an open dialog or menu", () => {
    const menu = document.createElement("div")
    menu.setAttribute("role", "menu")
    const item = document.createElement("div")
    menu.append(item)
    document.body.append(menu)
    expect(shortcutFor(press("j", {}, item))).toBeNull()
  })
})

describe("dispatchShortcut", () => {
  it("does nothing for keys nobody registered", () => {
    const event = press("q")
    const prevent = vi.spyOn(event, "preventDefault")
    expect(dispatchShortcut(event)).toBe(false)
    expect(prevent).not.toHaveBeenCalled()
  })

  it("lets a page's key win over the global one, and returning false passes it on", () => {
    const global = vi.fn()
    const page = vi.fn(() => false)
    renderHook(() => useShortcuts({ q: global }, { global: true }))
    const { unmount } = renderHook(() => useShortcuts({ q: page }))

    const event = press("q")
    const prevent = vi.spyOn(event, "preventDefault")
    expect(dispatchShortcut(event)).toBe(true)
    expect(page).toHaveBeenCalledOnce()
    expect(global).toHaveBeenCalledOnce()
    expect(prevent).toHaveBeenCalledOnce()
    unmount()
  })

  it("keeps the key for the page when its handler returns nothing", () => {
    const global = vi.fn()
    const page = vi.fn()
    renderHook(() => useShortcuts({ w: global }, { global: true }))
    renderHook(() => useShortcuts({ w: page }))

    expect(dispatchShortcut(press("w"))).toBe(true)
    expect(page).toHaveBeenCalledOnce()
    expect(global).not.toHaveBeenCalled()
  })
})
