import type { QueryClient } from "@tanstack/react-query"
import type { TFunction } from "i18next"
import { z } from "zod"

import {
  type AbsenceCreate,
  AbsenceKind,
  type AbsenceRead,
} from "@/api/generated/model"
import { createAbsenceBodyNoteMax as NOTE_MAX } from "@/api/generated/zod/capacity/capacity.zod"
import { queryPrefixesFor, refresh } from "@/api/liveUpdates"
import { addDays, today } from "@/lib/dates"
import { formatClock, parseIsoDate, toIsoDate } from "@/lib/format"

/** A day of the range that is off only from `start` to `end` ("08:00"). */
export interface PartialDayValues {
  date: string
  start: string
  end: string
}

const CLOCK = /^\d{2}:\d{2}$/

/** The times to pick for hours off: every quarter hour from 06:00 to 22:00 ("08:15"),
 *  plus `current` if it's another (entered through the API or Claude). */
export function clockItems(
  current: string,
): { value: string; label: string }[] {
  const values = Array.from({ length: 16 * 4 + 1 }, (_, index) => {
    const minutes = 6 * 60 + index * 15
    const hours = String(Math.floor(minutes / 60)).padStart(2, "0")
    return `${hours}:${String(minutes % 60).padStart(2, "0")}`
  })
  if (CLOCK.test(current) && !values.includes(current)) values.push(current)
  return values.sort().map((value) => ({ value, label: value }))
}

/** What the form edits; dates are API days ("2026-10-08"). */
export interface AbsenceFormValues {
  userId: string
  kind: AbsenceKind
  startDate: string
  endDate: string
  /** Empty: every day of the range is off entirely. */
  partialDays: PartialDayValues[]
  note: string
}

export function absenceFormDefaults({
  absence,
  userId,
  day,
}: {
  absence?: AbsenceRead
  userId: string
  day?: string
}): AbsenceFormValues {
  if (absence) {
    return {
      userId: absence.user.id,
      kind: absence.kind,
      startDate: absence.start_date,
      endDate: absence.end_date,
      partialDays: absence.partial_days.map((partial) => ({
        date: partial.date,
        start: formatClock(partial.start),
        end: formatClock(partial.end),
      })),
      note: absence.note,
    }
  }
  const start = day ?? today()
  return {
    userId,
    kind: AbsenceKind.vacation,
    startDate: start,
    endDate: start,
    partialDays: [],
    note: "",
  }
}

/** The first day of the range without hours yet, for a new row (or the start). */
export function nextPartialDate(values: AbsenceFormValues): string {
  const taken = new Set(values.partialDays.map((partial) => partial.date))
  for (
    let day = parseIsoDate(values.startDate);
    toIsoDate(day) <= values.endDate;
    day = addDays(day, 1)
  ) {
    if (!taken.has(toIsoDate(day))) return toIsoDate(day)
  }
  return values.startDate
}

/** Form validation with the backend's rules and translated messages. */
export function absenceFormSchema(t: TFunction) {
  return z
    .object({
      userId: z.string().min(1, t("absences.form.personRequired")),
      kind: z.enum(AbsenceKind),
      startDate: z.string().min(1, t("absences.form.dateRequired")),
      endDate: z.string().min(1, t("absences.form.dateRequired")),
      partialDays: z.array(
        z
          .object({
            date: z.string().min(1, t("absences.form.dateRequired")),
            start: z.string().regex(CLOCK, t("absences.form.hoursInvalid")),
            end: z.string().regex(CLOCK, t("absences.form.hoursInvalid")),
          })
          .refine((part) => part.start < part.end, {
            path: ["end"],
            message: t("absences.form.hoursEndBeforeStart"),
          }),
      ),
      note: z
        .string()
        .max(NOTE_MAX, t("absences.form.noteTooLong", { max: NOTE_MAX })),
    })
    .refine((values) => values.startDate <= values.endDate, {
      path: ["endDate"],
      message: t("absences.form.endBeforeStart"),
    })
    .refine(
      (values) =>
        values.partialDays.every(
          (partial) =>
            values.startDate <= partial.date && partial.date <= values.endDate,
        ),
      { path: ["partialDays"], message: t("absences.form.hoursOutOfRange") },
    )
    .refine(
      (values) =>
        new Set(values.partialDays.map((partial) => partial.date)).size ===
        values.partialDays.length,
      { path: ["partialDays"], message: t("absences.form.hoursTwice") },
    ) satisfies z.ZodType<AbsenceFormValues>
}

export function toAbsencePayload(values: AbsenceFormValues): AbsenceCreate {
  return {
    user_id: values.userId,
    kind: values.kind,
    start_date: values.startDate,
    end_date: values.endDate,
    partial_days: values.partialDays.map(({ date, start, end }) => ({
      date,
      start,
      end,
    })),
    note: values.note.trim(),
  }
}

/** Absences, weekly hours and capacity change together: the same queries the live
 *  updates refresh for those tables. */
export function invalidateCapacity(queryClient: QueryClient): Promise<void> {
  return refresh(queryClient, queryPrefixesFor(["absences", "work_schedules"]))
}

/** The person's other absences that share a day with the form's: on a whole day of
 *  either, or at times that overlap. The form can't be saved then. */
export function overlappingAbsences(
  values: AbsenceFormValues,
  others: AbsenceRead[],
  self?: string,
): AbsenceRead[] {
  const mine = new Map(values.partialDays.map((part) => [part.date, part]))
  return others.filter((other) => {
    if (other.id === self || other.user.id !== values.userId) return false
    // ISO date strings: Math.max and Math.min would turn them into NaN.
    const from =
      // biome-ignore lint/complexity/useMathMinMax: compares strings, see above
      other.start_date > values.startDate ? other.start_date : values.startDate
    // biome-ignore lint/complexity/useMathMinMax: compares strings, see above
    const to = other.end_date < values.endDate ? other.end_date : values.endDate
    for (
      let day = parseIsoDate(from);
      toIsoDate(day) <= to;
      day = addDays(day, 1)
    ) {
      const date = toIsoDate(day)
      const a = mine.get(date)
      const b = other.partial_days.find((part) => part.date === date)
      if (!a || !b) return true
      if (a.start < formatClock(b.end) && formatClock(b.start) < a.end)
        return true
    }
    return false
  })
}
