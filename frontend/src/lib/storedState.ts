import { useState } from "react"

/** State that the browser remembers under `key` (per person and browser, e.g. a folded
 *  group or a table's sort). Falls back to `initial` when storage is unavailable or holds
 *  something `parse` doesn't accept. */
export function useStoredState<T>(
  key: string,
  initial: T,
  parse: (stored: unknown) => T | undefined,
): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key)
      return stored === null ? initial : (parse(JSON.parse(stored)) ?? initial)
    } catch {
      return initial
    }
  })
  return [
    value,
    (next) => {
      setValue(next)
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        // Storage unavailable (private mode): it lasts until the page is left.
      }
    },
  ]
}
