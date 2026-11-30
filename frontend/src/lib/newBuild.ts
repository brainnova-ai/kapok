// After a deploy, a tab that was already open still runs the old build, whose page chunks
// are gone from the server: opening another page then fails to load its code. Reloading
// fetches the new build. Only once a minute, so a chunk that fails for another reason
// (offline) shows the error page instead of reloading over and over.

const RELOADED_AT = "kapok.reloadedForNewBuild"
const QUIET_MS = 60_000

/** Reloads the page unless it did so in the last minute; whether it reloads. */
export function reloadForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_AT) ?? 0)
    if (Date.now() - last < QUIET_MS) return false
    sessionStorage.setItem(RELOADED_AT, String(Date.now()))
  } catch {
    return false
  }
  window.location.reload()
  return true
}

/** Whether an error is a page's code that couldn't be loaded (each browser words it
 *  differently). */
export function isChunkLoadError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(
      error.message,
    )
  )
}

/** Vite reports failed preloads of page chunks as `vite:preloadError`. */
export function reloadOnNewBuild() {
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadForNewBuild()) event.preventDefault()
  })
}
