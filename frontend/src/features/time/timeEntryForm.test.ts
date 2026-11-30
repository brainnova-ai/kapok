import type { TFunction } from "i18next"
import { describe, expect, it } from "vitest"

import type { TimeEntryRead } from "@/api/generated/model"

import {
  appointmentFields,
  timeEntryFormDefaults,
  timeEntryFormSchema,
  toTimeEntryCreate,
  toTimeEntryUpdate,
} from "./timeEntryForm"

const t = ((key: string) => key) as TFunction
const task = { id: "t1", key: "WEB-1", title: "Build" }

const entry = {
  id: "e1",
  task,
  work_date: "2026-09-21",
  duration_minutes: 90,
  note: "Kickoff",
  billable: true,
} as TimeEntryRead

function errors(values: Partial<ReturnType<typeof timeEntryFormDefaults>>) {
  const result = timeEntryFormSchema(t).safeParse({
    ...timeEntryFormDefaults({ task }),
    duration: "1:00",
    ...values,
  })
  return result.success ? [] : result.error.issues.map((issue) => issue.message)
}

describe("time entry form", () => {
  it("validates task and duration", () => {
    expect(errors({})).toEqual([])
    expect(errors({ task: null })).toEqual(["time.form.taskRequired"])
    expect(errors({ duration: "" })).toEqual(["time.form.durationRequired"])
    expect(errors({ duration: "abc" })).toEqual(["time.form.durationInvalid"])
    expect(errors({ duration: "0:00" })).toEqual([
      "time.form.durationOutOfRange",
    ])
    expect(errors({ duration: "25" })).toEqual(["time.form.durationOutOfRange"])
  })

  it("builds a new entry; inherit leaves billable to the task", () => {
    const values = {
      ...timeEntryFormDefaults({ task, workDate: "2026-09-22" }),
      duration: "1,5",
      note: "  Call ",
    }
    expect(toTimeEntryCreate(values)).toEqual({
      task_id: "t1",
      work_date: "2026-09-22",
      duration_minutes: 90,
      note: "Call",
      billable: null,
    })
  })

  it("sends only what changed", () => {
    const values = timeEntryFormDefaults({ entry })
    expect(values.duration).toBe("1:30")
    expect(toTimeEntryUpdate(entry, values)).toEqual({})

    const other = { id: "t2", key: "WEB-2", title: "Other" }
    expect(
      toTimeEntryUpdate(entry, { ...values, task: other, duration: "2" }),
    ).toEqual({ task_id: "t2", duration_minutes: 120 })
    expect(toTimeEntryUpdate(entry, { ...values, billable: "no" })).toEqual({
      billable: false,
    })
  })
})

describe("booking an appointment", () => {
  const appointment = {
    id: "daily_20261111T080000Z",
    series_id: "daily",
    title: "Daily",
    start: "2026-11-11T09:00:00+01:00",
    end: "2026-11-11T09:15:00+01:00",
    work_date: "2026-11-11",
    minutes: 15,
    entry_ids: [],
    suggested_task: { id: "t1", key: "WEB-16", title: "Projektmanagement" },
  }

  it("prefills its day, length, title and the series' task", () => {
    expect(timeEntryFormDefaults({ appointment })).toEqual({
      task: appointment.suggested_task,
      workDate: "2026-11-11",
      duration: "0:15",
      note: "Daily",
      billable: "inherit",
    })
  })

  it("keeps its start only on its own day", () => {
    expect(appointmentFields(appointment, "2026-11-11")).toEqual({
      start_time: "09:00",
      calendar_event_id: "daily_20261111T080000Z",
      calendar_series_id: "daily",
    })
    expect(appointmentFields(appointment, "2026-11-12").start_time).toBeNull()
    expect(appointmentFields(undefined, "2026-11-12")).toEqual({})
  })
})
