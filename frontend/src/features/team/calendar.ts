import type { AbsenceRead, PartialDayRead } from "@/api/generated/model"
import { addDays } from "@/lib/dates"
import { parseIsoDate, toIsoDate } from "@/lib/format"

/** Every day of the month that `day` (an API day) is in. */
export function monthDays(day: string): string[] {
  const date = parseIsoDate(day)
  const year = date.getFullYear()
  const month = date.getMonth()
  const count = new Date(year, month + 1, 0).getDate()
  return Array.from({ length: count }, (_, index) =>
    toIsoDate(new Date(year, month, index + 1)),
  )
}

/** The first day of the month `offset` months away from `day`'s month. */
export function shiftMonth(day: string, offset: number): string {
  const date = parseIsoDate(day)
  return toIsoDate(new Date(date.getFullYear(), date.getMonth() + offset, 1))
}

export function isWeekend(day: string): boolean {
  const weekday = parseIsoDate(day).getDay()
  return weekday === 0 || weekday === 6
}

/** The day `offset` weeks away from `day`. */
export function shiftWeek(day: string, offset: number): string {
  return toIsoDate(addDays(parseIsoDate(day), offset * 7))
}

/** The clock times an absence is off on a day; undefined when it's the whole day. */
export function partOn(
  absence: AbsenceRead,
  day: string,
): PartialDayRead | undefined {
  return absence.partial_days.find((part) => part.date === day)
}

/** Someone's absences on a day, earliest first. Several only when each is off for
 *  part of the day. */
export function absencesOn(
  absences: AbsenceRead[],
  userId: string,
  day: string,
): AbsenceRead[] {
  const start = (absence: AbsenceRead) => partOn(absence, day)?.start ?? ""
  return absences
    .filter(
      (absence) =>
        absence.user.id === userId &&
        absence.start_date <= day &&
        day <= absence.end_date,
    )
    .sort((a, b) => start(a).localeCompare(start(b)))
}
