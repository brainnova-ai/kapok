import { describe, expect, it } from "vitest"

import type { NotificationRead } from "@/api/generated/model"

import { newToasts, toastPlan } from "./NotificationToasts"

const notification = (id: string, kind: NotificationRead["kind"]) =>
  ({ id, kind }) as NotificationRead

describe("newToasts", () => {
  it("pops up each new notification once, but no reminders, budgets or plans", () => {
    const seen = new Set(["old"])
    const list = [
      notification("old", "comment"),
      notification("new", "status"),
      notification("due", "due_soon"),
      notification("late", "overdue"),
      notification("budget", "budget"),
      notification("plan", "plan_conflicts"),
    ]
    expect(newToasts(list, seen).map((n) => n.id)).toEqual(["new"])
    expect(newToasts(list, seen)).toEqual([])
  })

  it("sums up three or more at once in one toast", () => {
    const some = (count: number) =>
      Array.from({ length: count }, (_, i) => notification(`n${i}`, "status"))
    expect(toastPlan(some(2))).toEqual({ each: some(2) })
    expect(toastPlan(some(3))).toEqual({ summary: 3 })
    expect(toastPlan(some(10))).toEqual({ summary: 10 })
  })
})
