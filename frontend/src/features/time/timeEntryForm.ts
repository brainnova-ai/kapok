import type { TFunction } from "i18next"
import { z } from "zod"

import type {
  AppointmentRead,
  TaskRef,
  TimeEntryCreate,
  TimeEntryRead,
  TimeEntryUpdate,
} from "@/api/generated/model"
import {
  createTimeEntryBodyDurationMinutesMax as DURATION_MAX,
  createTimeEntryBodyNoteMax as NOTE_MAX,
} from "@/api/generated/zod/time-entries/time-entries.zod"
import { today } from "@/lib/dates"
import {
  formatDuration,
  formatDurationInput,
  parseDuration,
} from "@/lib/format"

/** "inherit" takes the task's billable flag (new entries only). */
export type BillableChoice = "inherit" | "yes" | "no"

/** What the form edits: the duration is text ("1:30", "1,5") until it is submitted. */
export interface TimeEntryFormValues {
  task: TaskRef | null
  workDate: string
  duration: string
  note: string
  billable: BillableChoice
}

export function timeEntryFormDefaults({
  entry,
  task,
  workDate,
  appointment,
}: {
  entry?: TimeEntryRead
  task?: TaskRef
  workDate?: string
  appointment?: AppointmentRead
}): TimeEntryFormValues {
  if (entry) {
    return {
      task: entry.task,
      workDate: entry.work_date,
      duration: formatDurationInput(entry.duration_minutes),
      note: entry.note,
      billable: entry.billable ? "yes" : "no",
    }
  }
  if (appointment) {
    // Its day, length and title; the task its series was booked on last time.
    return {
      task: task ?? appointment.suggested_task ?? null,
      workDate: appointment.work_date,
      duration:
        appointment.minutes > 0 ? formatDurationInput(appointment.minutes) : "",
      note: appointment.title,
      billable: "inherit",
    }
  }
  return {
    task: task ?? null,
    workDate: workDate ?? today(),
    duration: "",
    note: "",
    billable: "inherit",
  }
}

/** Form validation with the backend's limits (from the generated schema) and translated messages. */
export function timeEntryFormSchema(t: TFunction) {
  return z.object({
    task: z.custom<TaskRef | null>(
      (value) => value !== null,
      t("time.form.taskRequired"),
    ),
    workDate: z.string().min(1, t("time.form.dateRequired")),
    duration: z.string().superRefine((value, context) => {
      const minutes = parseDuration(value)
      if (minutes === null) {
        context.addIssue({
          code: "custom",
          message: t("time.form.durationRequired"),
        })
      } else if (Number.isNaN(minutes)) {
        context.addIssue({
          code: "custom",
          message: t("time.form.durationInvalid"),
        })
      } else if (minutes < 1 || minutes > DURATION_MAX) {
        context.addIssue({
          code: "custom",
          message: t("time.form.durationOutOfRange", {
            max: formatDuration(DURATION_MAX),
          }),
        })
      }
    }),
    note: z
      .string()
      .max(NOTE_MAX, t("time.form.noteTooLong", { max: NOTE_MAX })),
    billable: z.enum(["inherit", "yes", "no"]),
  }) satisfies z.ZodType<TimeEntryFormValues>
}

function billableValue(choice: BillableChoice): boolean | null {
  return choice === "inherit" ? null : choice === "yes"
}

export function toTimeEntryCreate(
  values: TimeEntryFormValues,
): TimeEntryCreate {
  return {
    task_id: values.task?.id ?? "",
    work_date: values.workDate,
    duration_minutes: parseDuration(values.duration) ?? 0,
    note: values.note.trim(),
    billable: billableValue(values.billable),
  }
}

/** What booking an appointment adds to a new entry: which appointment it was, and when
 *  it started (local clock, as the API sends it) while the entry stays on its day. */
export function appointmentFields(
  appointment: AppointmentRead | undefined,
  workDate: string,
): Pick<
  TimeEntryCreate,
  "start_time" | "calendar_event_id" | "calendar_series_id"
> {
  if (!appointment) return {}
  return {
    start_time:
      appointment.work_date === workDate
        ? appointment.start.slice(11, 16)
        : null,
    calendar_event_id: appointment.id,
    calendar_series_id: appointment.series_id,
  }
}

/** Only what changed, so moving an entry to another task takes that task's billable flag
 *  unless it was changed here too. */
export function toTimeEntryUpdate(
  entry: TimeEntryRead,
  values: TimeEntryFormValues,
): TimeEntryUpdate {
  const next = toTimeEntryCreate(values)
  const changes: TimeEntryUpdate = {}
  if (next.task_id !== entry.task.id) changes.task_id = next.task_id
  if (next.work_date !== entry.work_date) changes.work_date = next.work_date
  if (next.duration_minutes !== entry.duration_minutes) {
    changes.duration_minutes = next.duration_minutes
  }
  if (next.note !== entry.note) changes.note = next.note
  if (next.billable !== null && next.billable !== entry.billable) {
    changes.billable = next.billable
  }
  return changes
}
