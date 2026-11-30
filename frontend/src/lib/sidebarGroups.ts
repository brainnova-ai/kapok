import { useSyncExternalStore } from "react"

// Per browser, like the project list (lib/sidebarProjects.ts): which of the sidebar's
// groups are open. "Verwalten" starts folded, the others open.
const STORAGE_KEY = "kapok.sidebar-groups"

export type NavGroupKey = "mine" | "team" | "manage"

type OpenGroups = Record<NavGroupKey, boolean>

const DEFAULTS: OpenGroups = { mine: true, team: true, manage: false }

function read(): OpenGroups {
  try {
    const stored: Partial<Record<string, unknown>> = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}",
    )
    const open = { ...DEFAULTS }
    for (const key of Object.keys(DEFAULTS) as NavGroupKey[]) {
      const value = stored[key]
      if (typeof value === "boolean") open[key] = value
    }
    return open
  } catch {
    return { ...DEFAULTS }
  }
}

let current = read()
const listeners = new Set<() => void>()

export function setNavGroupOpen(key: NavGroupKey, open: boolean) {
  current = { ...current, [key]: open }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // Storage may be unavailable (private mode); the choice then lasts for this tab only.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNavGroupOpen(key: NavGroupKey): boolean {
  return useSyncExternalStore(subscribe, () => current[key])
}
