import { getISOWeek } from "date-fns"

import { parseIsoDate, toIsoDate } from "./format"

/** Local "today" and friends as API day strings ("2026-09-26"). Weeks start on Monday. */
export function today(now = new Date()): string {
  return toIsoDate(now)
}

export function addDays(from: Date, days: number): Date {
  const date = new Date(from)
  date.setDate(date.getDate() + days)
  return date
}

export function startOfWeek(now = new Date()): string {
  const weekday = (now.getDay() + 6) % 7 // Monday = 0
  return toIsoDate(addDays(now, -weekday))
}

export function endOfWeek(now = new Date()): string {
  const weekday = (now.getDay() + 6) % 7
  return toIsoDate(addDays(now, 6 - weekday))
}

/** The seven days (Monday to Sunday) of the week that contains `day`. */
export function weekDays(day: string): string[] {
  const monday = parseIsoDate(startOfWeek(parseIsoDate(day)))
  return Array.from({ length: 7 }, (_, index) =>
    toIsoDate(addDays(monday, index)),
  )
}

/** ISO calendar week number (KW), e.g. 39 for 2026-09-21. */
export function isoWeek(day: string): number {
  return getISOWeek(parseIsoDate(day))
}

/** Whether the month that contains `day` has fully ended: today lies in a later month. */
export function isMonthOver(day: string, now = new Date()): boolean {
  const date = parseIsoDate(day)
  const nextMonth = new Date(date.getFullYear(), date.getMonth() + 1, 1)
  return toIsoDate(nextMonth) <= today(now)
}
