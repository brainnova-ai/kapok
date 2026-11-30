import type { TFunction } from "i18next"
import { z } from "zod"

import type { AllocationCreate, AllocationRead } from "@/api/generated/model"
import {
  createAllocationBodyMinutesPerWeekMax as MINUTES_MAX,
  createAllocationBodyNoteMax as NOTE_MAX,
} from "@/api/generated/zod/allocations/allocations.zod"
import { today } from "@/lib/dates"
import {
  formatDuration,
  formatDurationInput,
  parseDuration,
} from "@/lib/format"

/** The person "Jemand": not decided yet who (no `user_id`). */
export const SOMEONE = "someone"

/** What the form edits: the hours per week are typed like an estimate ("16", "7:30",
 *  "7,5"); dates are API days ("2027-01-04"). */
export interface AllocationFormValues {
  /** A user id, or SOMEONE. */
  userId: string
  hours: string
  startsOn: string
  endsOn: string
  note: string
}

/** An existing reservation's values, or a new one's from today on (the end is left to
 *  pick, so nobody plans an open-ended reservation by accident). */
export function allocationFormDefaults(
  allocation?: AllocationRead,
): AllocationFormValues {
  if (allocation) {
    return {
      userId: allocation.user?.id ?? SOMEONE,
      hours: formatDurationInput(allocation.minutes_per_week),
      startsOn: allocation.starts_on,
      endsOn: allocation.ends_on,
      note: allocation.note,
    }
  }
  return {
    userId: SOMEONE,
    hours: "",
    startsOn: today(),
    endsOn: "",
    note: "",
  }
}

/** Form validation with the backend's limits and translated messages. */
export function allocationFormSchema(t: TFunction) {
  return z
    .object({
      userId: z.string(),
      hours: z.string().superRefine((value, context) => {
        const minutes = parseDuration(value)
        if (minutes === null) {
          context.addIssue({
            code: "custom",
            message: t("allocations.form.hoursRequired"),
          })
        } else if (Number.isNaN(minutes)) {
          context.addIssue({
            code: "custom",
            message: t("allocations.form.hoursInvalid"),
          })
        } else if (minutes < 1 || minutes > MINUTES_MAX) {
          context.addIssue({
            code: "custom",
            message: t("allocations.form.hoursOutOfRange", {
              max: formatDuration(MINUTES_MAX),
            }),
          })
        }
      }),
      startsOn: z.string().min(1, t("allocations.form.dateRequired")),
      endsOn: z.string().min(1, t("allocations.form.dateRequired")),
      note: z
        .string()
        .max(NOTE_MAX, t("allocations.form.noteTooLong", { max: NOTE_MAX })),
    })
    .refine(
      (values) =>
        values.startsOn === "" ||
        values.endsOn === "" ||
        values.startsOn <= values.endsOn,
      { path: ["endsOn"], message: t("allocations.form.endBeforeStart") },
    ) satisfies z.ZodType<AllocationFormValues>
}

/** The request body without the project: a change sends it as it is, a new reservation
 *  with its project. */
export function toAllocationPayload(
  values: AllocationFormValues,
): Omit<AllocationCreate, "project_id"> {
  return {
    user_id: values.userId === SOMEONE ? null : values.userId,
    minutes_per_week: parseDuration(values.hours) ?? 0,
    starts_on: values.startsOn,
    ends_on: values.endsOn,
    note: values.note.trim(),
  }
}
