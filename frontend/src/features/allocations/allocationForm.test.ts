import { describe, expect, it } from "vitest"

import type { AllocationRead } from "@/api/generated/model"
import i18n from "@/i18n"
import { today } from "@/lib/dates"

import {
  type AllocationFormValues,
  allocationFormDefaults,
  allocationFormSchema,
  SOMEONE,
  toAllocationPayload,
} from "./allocationForm"

const schema = allocationFormSchema(i18n.t)

const valid: AllocationFormValues = {
  userId: SOMEONE,
  hours: "16",
  startsOn: "2027-01-04",
  endsOn: "2027-03-26",
  note: "",
}

function messages(changes: Partial<AllocationFormValues>): string[] {
  const result = schema.safeParse({ ...valid, ...changes })
  return result.success ? [] : result.error.issues.map((issue) => issue.message)
}

describe("allocation form", () => {
  it("takes hours per week typed like an estimate", () => {
    for (const hours of ["16", "7:30", "7,5", "45m", "168"]) {
      expect(messages({ hours })).toEqual([])
    }
  })

  it("requires hours that are a duration of more than 0 and at most a week", () => {
    expect(messages({ hours: " " })).toEqual(["Gib die Stunden pro Woche ein."])
    expect(messages({ hours: "zwei Tage" })).toEqual([
      "Gib eine Dauer ein, z. B. 16, 7:30 oder 7,5.",
    ])
    const outOfRange = "Gib mehr als 0 und höchstens 168:00 h pro Woche ein."
    expect(messages({ hours: "0" })).toEqual([outOfRange])
    expect(messages({ hours: "168:01" })).toEqual([outOfRange])
  })

  it("requires both days, the end not before the start", () => {
    expect(messages({ endsOn: "" })).toEqual(["Wähle ein Datum."])
    expect(messages({ startsOn: "2027-03-27" })).toEqual([
      "Das Ende liegt vor dem Anfang.",
    ])
    expect(messages({ startsOn: "2027-03-26" })).toEqual([])
  })

  it("limits the note to the backend's maximum", () => {
    expect(messages({ note: "x".repeat(500) })).toEqual([])
    expect(messages({ note: "x".repeat(501) })).toEqual([
      "Die Notiz darf höchstens 500 Zeichen lang sein.",
    ])
  })

  it("converts form values to the API payload", () => {
    expect(
      toAllocationPayload({ ...valid, hours: "7:30", note: " Phase 2 " }),
    ).toEqual({
      user_id: null,
      minutes_per_week: 450,
      starts_on: "2027-01-04",
      ends_on: "2027-03-26",
      note: "Phase 2",
    })
    expect(toAllocationPayload({ ...valid, userId: "anna" }).user_id).toBe(
      "anna",
    )
  })

  it("starts a new one today with someone and the end to pick", () => {
    expect(allocationFormDefaults()).toEqual({
      userId: SOMEONE,
      hours: "",
      startsOn: today(),
      endsOn: "",
      note: "",
    })
  })

  it("prefills from an existing reservation", () => {
    const allocation: AllocationRead = {
      id: "a1",
      project: {
        id: "p1",
        key: "WR",
        name: "Website-Relaunch",
        color: "teal",
        is_template: false,
      },
      user: { id: "anna", name: "Anna", avatar_url: null },
      minutes_per_week: 990,
      starts_on: "2027-01-04",
      ends_on: "2027-03-26",
      note: "Phase 2",
      archived_at: null,
      created_at: "2026-10-15T08:00:00Z",
    }
    expect(allocationFormDefaults(allocation)).toEqual({
      userId: "anna",
      hours: "16:30",
      startsOn: "2027-01-04",
      endsOn: "2027-03-26",
      note: "Phase 2",
    })
    expect(allocationFormDefaults({ ...allocation, user: null }).userId).toBe(
      SOMEONE,
    )
  })
})
