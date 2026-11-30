import { useSyncExternalStore } from "react"

export const themeModes = ["light", "dark", "system"] as const
export type ThemeMode = (typeof themeModes)[number]
export const sidebarStyles = ["light", "teal"] as const
export type SidebarStyle = (typeof sidebarStyles)[number]

export interface Appearance {
  mode: ThemeMode
  sidebar: SidebarStyle
}

// Per browser, not in the profile: a laptop and an external screen may want different modes.
const STORAGE_KEY = "kapok.appearance"
const defaults: Appearance = { mode: "light", sidebar: "light" }
const darkQuery = "(prefers-color-scheme: dark)"

function read(): Appearance {
  try {
    const stored: Partial<Appearance> = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}",
    )
    return {
      mode: themeModes.includes(stored.mode as ThemeMode)
        ? (stored.mode as ThemeMode)
        : defaults.mode,
      sidebar: sidebarStyles.includes(stored.sidebar as SidebarStyle)
        ? (stored.sidebar as SidebarStyle)
        : defaults.sidebar,
    }
  } catch {
    return defaults
  }
}

let current = read()
const listeners = new Set<() => void>()

/** Sets the classes the theme in index.css keys on: `dark` and `sidebar-teal` on <html>. */
function apply() {
  const dark =
    current.mode === "dark" ||
    (current.mode === "system" && window.matchMedia(darkQuery).matches)
  const root = document.documentElement
  root.classList.toggle("dark", dark)
  root.classList.toggle("sidebar-teal", current.sidebar === "teal")
  root.style.colorScheme = dark ? "dark" : "light"
}

/** Call once before the first render, so the first paint is already in the right mode. */
export function initAppearance() {
  apply()
  window.matchMedia(darkQuery).addEventListener("change", apply)
}

export function setAppearance(next: Partial<Appearance>) {
  current = { ...current, ...next }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // Storage may be unavailable (private mode); the choice then lasts for this tab only.
  }
  apply()
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, () => current)
}
