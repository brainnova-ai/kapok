import type { TFunction } from "i18next"
import { z } from "zod"

import type { WorkScheduleCreate } from "@/api/generated/model"
import { createWorkScheduleBodyWeekdayMinutesItemMax as DAY_MAX } from "@/api/generated/zod/capacity/capacity.zod"
import { today } from "@/lib/dates"
import { formatDurationInput, parseDuration } from "@/lib/format"

/** Monday first, like the API's `weekday_minutes`. */
export const WEEKDAY_COUNT = 7

/** What the form edits: a start date and the seven days' typed hours ("8", "7:30"). */
export interface ScheduleFormValues {
  validFrom: string
  days: string[]
}

/** A new version starts today with the current version's hours prefilled. */
export function scheduleFormDefaults(
  weekdayMinutes?: number[],
): ScheduleFormValues {
  return { validFrom: today(), days: toDayInputs(weekdayMinutes) }
}

/** The seven fields' texts for a version ("8:00", empty for 0). */
export function toDayInputs(weekdayMinutes?: number[]): string[] {
  return Array.from({ length: WEEKDAY_COUNT }, (_, day) => {
    const minutes = weekdayMinutes?.[day] ?? 0
    return minutes === 0 ? "" : formatDurationInput(minutes)
  })
}

/** Typed hours per day ("8", "7:30", "4,5", empty for none) into minutes; `null` if a
 *  field isn't a duration or exceeds what the backend allows per day. */
export function parseDayInputs(inputs: string[]): number[] | null {
  const minutes = inputs.map((input) => parseDuration(input) ?? 0)
  return minutes.every(
    (value) => !Number.isNaN(value) && value >= 0 && value <= DAY_MAX,
  )
    ? minutes
    : null
}

/** Form validation with the backend's limits and translated messages. */
export function scheduleFormSchema(t: TFunction) {
  return z.object({
    validFrom: z.string().min(1, t("schedule.form.dateRequired")),
    days: z
      .array(z.string())
      .refine(
        (days) => parseDayInputs(days) !== null,
        t("schedule.form.hoursInvalid"),
      ),
  }) satisfies z.ZodType<ScheduleFormValues>
}

/** The request body; null if the hours don't parse (the schema catches that first). */
export function toSchedulePayload(
  values: ScheduleFormValues,
  userId: string,
): WorkScheduleCreate | null {
  const minutes = parseDayInputs(values.days)
  return minutes === null
    ? null
    : {
        user_id: userId,
        valid_from: values.validFrom,
        weekday_minutes: minutes,
      }
}
