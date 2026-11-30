import type { AbsenceRead, WorkScheduleRead } from "@/api/generated/model"
import { addDays } from "@/lib/dates"
import { parseIsoDate, toIsoDate } from "@/lib/format"

import { partOn } from "./calendar"
import { scheduleOn } from "./schedule"

/** The day `offset` days away from `day` (API days). */
export function shiftDay(day: string, offset: number): string {
  return toIsoDate(addDays(parseIsoDate(day), offset))
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (parseIsoDate(to).getTime() - parseIsoDate(from).getTime()) / 86_400_000,
  )
}

/** The vacation that starts next, on `from` or later, anyone's; ties by name. */
export function nextVacation(
  absences: AbsenceRead[],
  from: string,
): AbsenceRead | undefined {
  return absences
    .filter(
      (absence) => absence.kind === "vacation" && absence.start_date >= from,
    )
    .sort(
      (a, b) =>
        a.start_date.localeCompare(b.start_date) ||
        a.user.name.localeCompare(b.user.name),
    )[0]
}

/** Someone's vacation that covers `day` (also a part of it), if any. */
export function vacationOn(
  absences: AbsenceRead[],
  userId: string,
  day: string,
): AbsenceRead | undefined {
  return absences.find(
    (absence) =>
      absence.kind === "vacation" &&
      absence.user.id === userId &&
      absence.start_date <= day &&
      day <= absence.end_date,
  )
}

/** The first working day after an absence ending on `end`: per the person's schedule
 *  version in force then (when it has any hours), else Monday to Friday; holidays skipped. */
export function returnDay(
  end: string,
  versions: WorkScheduleRead[] = [],
  holidays: ReadonlySet<string> = new Set(),
): string {
  const works = (day: string, useSchedule: boolean) => {
    if (holidays.has(day)) return false
    const weekday = (parseIsoDate(day).getDay() + 6) % 7
    const schedule = useSchedule ? scheduleOn(versions, day) : undefined
    if (schedule?.weekday_minutes.some((minutes) => minutes > 0))
      return (schedule.weekday_minutes[weekday] ?? 0) > 0
    return weekday < 5
  }
  for (const useSchedule of [true, false]) {
    for (let offset = 1; offset <= 31; offset++) {
      const day = shiftDay(end, offset)
      if (works(day, useSchedule)) return day
    }
  }
  return shiftDay(end, 1)
}

/** Where a day sits in a vacation's run of cells: the run starts at the vacation's first
 *  day or at the first day shown, and the face goes there. Partial days stay chips of
 *  their own. */
export function runPosition(
  absence: AbsenceRead,
  day: string,
  firstShown: string,
): { joinsPrevious: boolean; joinsNext: boolean; start: boolean } {
  const whole = (on: string) => partOn(absence, on) === undefined
  const isWhole = whole(day)
  // Nothing to join before the first day shown.
  const joinsPrevious =
    isWhole &&
    day > absence.start_date &&
    day > firstShown &&
    whole(shiftDay(day, -1))
  const joinsNext = isWhole && day < absence.end_date && whole(shiftDay(day, 1))
  return {
    joinsPrevious,
    joinsNext,
    start: day === absence.start_date || day === firstShown,
  }
}
