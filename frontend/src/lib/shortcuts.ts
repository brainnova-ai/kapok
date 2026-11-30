import { useEffect, useRef } from "react"

import { useGetMe } from "@/api/generated/users/users"

import { createFlag } from "./flag"

/** What a key does; it gets the event, e.g. to check which element has the focus. Returning
 *  false passes the key on (e.g. Enter when no task row has the focus). */
export type ShortcutHandler = (event: KeyboardEvent) => unknown
export type ShortcutMap = Partial<Record<string, ShortcutHandler>>

// Typing goes to these, never to a shortcut (the description editor's root is
// contenteditable="true").
const EDITABLE =
  "input, textarea, select, [contenteditable='true'], [contenteditable='']"
// An open popup has the focus; its own keys win there (Escape, arrows, typing to filter).
const POPUP =
  "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']"

/** The shortcut key an event stands for ("c", "?", "Enter"), or null when the key belongs
 *  to something else: a key combination, typing in a field or the description editor, or
 *  an open dialog, menu or list. */
export function shortcutFor(event: KeyboardEvent): string | null {
  if (event.defaultPrevented || event.repeat) return null
  if (event.ctrlKey || event.metaKey || event.altKey) return null
  const target = event.target
  if (target instanceof Element && target.closest(`${EDITABLE}, ${POPUP}`)) {
    return null
  }
  return event.key
}

// The registered maps, newest last. The global keys are kept apart and asked last: React
// mounts a page before the layout's global keys, so "newest" alone wouldn't let a page win.
const maps: { current: ShortcutMap; global: boolean }[] = []

/** Runs the newest handler for an event's key that takes it. Returns whether one did. */
export function dispatchShortcut(event: KeyboardEvent): boolean {
  const key = shortcutFor(event)
  if (key === null) return false
  const ordered = [
    ...maps.filter((entry) => !entry.global).reverse(),
    ...maps.filter((entry) => entry.global),
  ]
  for (const entry of ordered) {
    const handler = entry.current[key]
    if (handler && handler(event) !== false) {
      event.preventDefault()
      return true
    }
  }
  return false
}

/** Whether the signed-in person turned the single-key shortcuts on (off by default). */
export function useShortcutsEnabled(): boolean {
  return useGetMe().data?.keyboard_shortcuts === true
}

/** Listens for the shortcuts, while they're turned on; mounted once in the app's layout. */
export function useShortcutListener(): void {
  const enabled = useShortcutsEnabled()
  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => void dispatchShortcut(event)
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [enabled])
}

/** Registers keys for as long as the component is mounted. A page's keys override the
 *  global ones (`global: true`, the layout's) with the same letter, e.g. `t` on a task page. */
export function useShortcuts(
  map: ShortcutMap,
  { global = false }: { global?: boolean } = {},
): void {
  const entry = useRef({ current: map, global })
  useEffect(() => {
    entry.current.current = map
  })
  useEffect(() => {
    const registered = entry.current
    maps.push(registered)
    return () => {
      maps.splice(maps.indexOf(registered), 1)
    }
  }, [])
}

/** The task rows in the order they're shown (all tables on the page, subtasks included). */
function taskRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-task-row]")]
}

/** j/k: moves the focus to the next or previous task row (the first one to begin with). */
export function focusTaskRow(step: 1 | -1): void {
  const rows = taskRows()
  if (rows.length === 0) return
  const current = rows.findIndex((row) => row.contains(document.activeElement))
  const next =
    current === -1
      ? step === 1
        ? 0
        : rows.length - 1
      : Math.min(rows.length - 1, Math.max(0, current + step))
  rows[next]?.focus()
}

/** The task row that has the focus itself (not a button inside it), if any. */
export function focusedTaskRow(event: KeyboardEvent): HTMLElement | null {
  const target = event.target
  return target instanceof HTMLElement && target.hasAttribute("data-task-row")
    ? target
    : null
}

// Whether the overview of all shortcuts ("?") is open.
const overview = createFlag()

export const setShortcutsOverviewOpen = overview.set
export const useShortcutsOverviewOpen = overview.use
