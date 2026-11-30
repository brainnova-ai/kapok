import { useSyncExternalStore } from "react"

/** A boolean that lives outside React (module-level state, e.g. whether a dialog is open),
 *  so shortcuts, buttons and the dialog itself can all set it; `use` re-renders on change. */
export function createFlag(initial = false) {
  let value = initial
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }
  return {
    get: () => value,
    set(next: boolean) {
      value = next
      for (const listener of listeners) listener()
    },
    use: () => useSyncExternalStore(subscribe, () => value),
  }
}
