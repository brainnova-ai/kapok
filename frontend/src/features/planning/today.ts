import type { DayPlanDay, DayPlanWork } from "@/api/generated/model"
import { addDays, today } from "@/lib/dates"
import { toIsoDate } from "@/lib/format"

/** Why a task is on today's plan, by its due date. */
export type TodayReason =
  | { kind: "repeat" }
  | { kind: "overdue"; due: string }
  | { kind: "dueToday" }
  | { kind: "dueTomorrow" }
  | { kind: "dueOn"; due: string }

export function todayReason(work: DayPlanWork, now = new Date()): TodayReason {
  if (work.flags.includes("projected_repeat")) return { kind: "repeat" }
  const due = work.due_date
  const day = today(now)
  if (due === null || due > toIsoDate(addDays(now, 1))) {
    return { kind: "dueOn", due: due ?? day }
  }
  if (due < day) return { kind: "overdue", due }
  return due === day ? { kind: "dueToday" } : { kind: "dueTomorrow" }
}

/** Today's figures: what's planned, what the appointments still take, what's logged. */
export function todaySummary(day: DayPlanDay) {
  return {
    planned: day.work.reduce((sum, work) => sum + work.minutes, 0),
    appointments: day.appointment_minutes,
    logged: day.logged_minutes,
  }
}
