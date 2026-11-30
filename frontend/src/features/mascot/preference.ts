import { useSyncExternalStore } from "react"

/** always: everywhere (empty states too); successes: only when something got done; off. */
export const mascotPreferences = ["always", "successes", "off"] as const
export type MascotPreference = (typeof mascotPreferences)[number]

export interface MascotSettings {
  mascot: MascotPreference
  /** Opt-in "Feierabend" toast at the end of the day. */
  endOfDayToast: boolean
}

// Per browser, like the appearance (lib/appearance.ts).
export const MASCOT_STORAGE_KEY = "kapok.mascot"
export const mascotDefaults: MascotSettings = {
  mascot: "always",
  endOfDayToast: false,
}

/** The stored settings, with defaults for anything missing or invalid. */
export function readMascotSettings(): MascotSettings {
  try {
    const stored: Partial<MascotSettings> = JSON.parse(
      localStorage.getItem(MASCOT_STORAGE_KEY) ?? "{}",
    )
    return {
      mascot: mascotPreferences.includes(stored.mascot as MascotPreference)
        ? (stored.mascot as MascotPreference)
        : mascotDefaults.mascot,
      endOfDayToast:
        typeof stored.endOfDayToast === "boolean"
          ? stored.endOfDayToast
          : mascotDefaults.endOfDayToast,
    }
  } catch {
    return mascotDefaults
  }
}

let current = readMascotSettings()
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

export function setMascotSettings(next: Partial<MascotSettings>) {
  current = { ...current, ...next }
  try {
    localStorage.setItem(MASCOT_STORAGE_KEY, JSON.stringify(current))
  } catch {
    // Storage may be unavailable (private mode); the choice then lasts for this tab only.
  }
  notify()
}

/** Re-reads storage (tests, or another tab changed it). */
export function reloadMascotSettings() {
  current = readMascotSettings()
  notify()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMascotSettings(): MascotSettings {
  return useSyncExternalStore(subscribe, () => current)
}

/** Whether Fauli may appear: `showAmbient` for empty states and decoration, `showSuccess`
 * for moments when something got done. Motion follows prefers-reduced-motion in CSS. */
export function useMascot() {
  const { mascot, endOfDayToast } = useMascotSettings()
  return {
    preference: mascot,
    showAmbient: mascot === "always",
    showSuccess: mascot !== "off",
    endOfDayToast,
  }
}
