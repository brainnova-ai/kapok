import { useEffect, useSyncExternalStore } from "react"

import { useSidebar } from "@/components/ui/sidebar"

/** Where a bell sits: the top bar, and next to "Mein Bereich" in the sidebar. */
export type BellPlace = "topbar" | "sidebar"

// Which bell's list is open (one at a time): shared by the bells and the "n neue
// Benachrichtigungen" toast, which opens the one that's shown.
let open: BellPlace | null = null
// The bell on screen (there's one at a time; see useBellShown).
let shown: BellPlace = "topbar"
const listeners = new Set<() => void>()

export function setBellOpen(next: boolean, place: BellPlace = shown) {
  if (next) open = place
  else if (open === place) open = null
  else return
  for (const listener of listeners) listener()
}

export function useBellOpen(place: BellPlace = "topbar"): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open === place,
  )
}

/** Only one bell is shown: the sidebar's while the sidebar is open (expanded, or open
 *  on a phone), the top bar's while it's collapsed or closed. */
export function useBellShown(place: BellPlace): boolean {
  const { state, isMobile, openMobile } = useSidebar()
  const sidebarOpen = isMobile ? openMobile : state === "expanded"
  const visible = (place === "sidebar") === sidebarOpen
  useEffect(() => {
    if (!visible) return
    shown = place
    // A list open in the bell that goes away closes with it.
    return () => setBellOpen(false, place)
  }, [visible, place])
  return visible
}
