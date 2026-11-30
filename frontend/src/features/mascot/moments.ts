import { useEffect, useState } from "react"

import { today } from "@/lib/dates"
import { parseIsoDate } from "@/lib/format"

/* The rules behind Fauli's small moments (timer stretch, week complete, end of day,
   loading), kept pure so they can be tested without rendering. */

/** Moments that show at most once per day, each remembered per browser. */
export type DailyMoment = "stretch" | "endOfDay"

const dailyKeys: Record<DailyMoment, string> = {
  stretch: "kapok.mascot.stretch",
  endOfDay: "kapok.mascot.endOfDay",
}

// Also kept here, for when storage is unavailable (private mode): then a moment shows
// once per day and page load.
const shownInPage = new Map<DailyMoment, string>()

/** Whether the moment already showed today. */
export function shownToday(moment: DailyMoment, now = new Date()): boolean {
  const day = today(now)
  if (shownInPage.get(moment) === day) return true
  try {
    return localStorage.getItem(dailyKeys[moment]) === day
  } catch {
    return false
  }
}

/** Remembers that the moment showed today. */
export function markShownToday(moment: DailyMoment, now = new Date()) {
  shownInPage.set(moment, today(now))
  try {
    localStorage.setItem(dailyKeys[moment], today(now))
  } catch {
    // Storage may be unavailable (private mode); then it can show again after a reload.
  }
}

/** Forgets every moment shown in this page (for tests). */
export function resetShownInPage() {
  shownInPage.clear()
}

/** Two hours of one timer without a break. */
export const STRETCH_AFTER_SECONDS = 2 * 60 * 60

/** Whether a timer running for `elapsedSeconds` is due for a stretch. */
export function stretchDue(elapsedSeconds: number): boolean {
  return elapsedSeconds >= STRETCH_AFTER_SECONDS
}

/** Whether the viewed week (Monday to Sunday) is fully logged: it is the current week,
 *  today is Friday or later, and the logged hours reach a target there is one for. */
export function weekComplete({
  days,
  targetMinutes,
  loggedMinutes,
  now = new Date(),
}: {
  days: string[]
  targetMinutes: number
  loggedMinutes: number
  now?: Date
}): boolean {
  const day = today(now)
  if (!days.includes(day)) return false
  const weekday = (parseIsoDate(day).getDay() + 6) % 7 // Monday = 0
  return weekday >= 4 && targetMinutes > 0 && loggedMinutes >= targetMinutes
}

/** Whether today's hours are done: a target, reached, and no timer running. */
export function dayComplete({
  targetMinutes,
  loggedMinutes,
  timerRunning,
}: {
  targetMinutes: number
  loggedMinutes: number
  timerRunning: boolean
}): boolean {
  return !timerRunning && targetMinutes > 0 && loggedMinutes >= targetMinutes
}

/** Loads shorter than this keep their skeleton; longer ones get the climbing Fauli. */
export const LOADER_DELAY_MS = 800

/** False at first, true once the component has been mounted for `ms`. */
export function useDelayed(ms: number): boolean {
  const [done, setDone] = useState(false)
  useEffect(() => {
    const timeout = window.setTimeout(() => setDone(true), ms)
    return () => window.clearTimeout(timeout)
  }, [ms])
  return done
}
