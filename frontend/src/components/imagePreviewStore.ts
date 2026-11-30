import { useSyncExternalStore } from "react"

export interface PreviewImage {
  src: string
  alt: string
}

// The image shown large (ImagePreview, mounted once in the app's root); the editors open it
// from outside React (imageExtensions.ts).
let current: PreviewImage | null = null
const listeners = new Set<() => void>()

export function setImagePreview(image: PreviewImage | null) {
  current = image
  for (const listener of listeners) listener()
}

/** The image shown now (for tests and code outside React). */
export function currentPreview(): PreviewImage | null {
  return current
}

export function useImagePreview(): PreviewImage | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )
}
