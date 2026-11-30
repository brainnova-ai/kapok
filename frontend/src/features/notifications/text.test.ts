import type { TFunction } from "i18next"
import { describe, expect, it } from "vitest"

import type {
  NotificationBudget,
  NotificationPlan,
  NotificationRead,
} from "@/api/generated/model"
import i18n from "@/i18n"

import { notificationContext, notificationText } from "./text"

// Echoes the key and its values, so the tests check which text is picked.
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction

// Saturday, 26 Sep 2026.
const now = new Date(2026, 8, 26, 10)

const base: NotificationRead = {
  id: "n1",
  kind: "assigned",
  actor: { id: "u1", name: "Anna", avatar_url: null },
  project: {
    id: "p1",
    key: "WEB",
    name: "Website",
    color: "teal",
    is_template: false,
  },
  task: { id: "t1", key: "WEB-1", title: "Build" },
  comment: null,
  status: null,
  reaction: null,
  due_date: null,
  budget: null,
  plan: null,
  read_at: null,
  created_at: "2026-09-26T08:00:00Z",
}

describe("notificationText", () => {
  it("names who did what on which task", () => {
    expect(notificationText(t, base, now)).toBe(
      'notifications.text.assigned {"name":"Anna","key":"WEB-1"}',
    )
    expect(
      notificationText(t, { ...base, kind: "status", status: "done" }, now),
    ).toContain("notifications.text.status ")
  })

  it("tells a project chat mention or message from a task's", () => {
    expect(
      notificationText(t, { ...base, kind: "mention", task: null }, now),
    ).toBe('notifications.text.mentionChat {"name":"Anna","project":"Website"}')
    expect(
      notificationText(t, { ...base, kind: "comment", task: null }, now),
    ).toBe('notifications.text.commentChat {"name":"Anna","project":"Website"}')
  })

  it("says today, tomorrow or the date for due tasks", () => {
    const due = (due_date: string) =>
      notificationText(
        t,
        { ...base, kind: "due_soon", actor: null, due_date },
        now,
      )
    expect(due("2026-09-26")).toContain("notifications.text.dueToday")
    expect(due("2026-09-27")).toContain("notifications.text.dueTomorrow")
    expect(due("2026-09-20")).toContain("notifications.text.dueOn")
  })

  it("says since when a task is overdue", () => {
    const overdue = (due_date: string) =>
      notificationText(
        t,
        { ...base, kind: "overdue", actor: null, due_date },
        now,
      )
    expect(overdue("2026-09-25")).toBe(
      'notifications.text.overdueYesterday {"key":"WEB-1"}',
    )
    expect(overdue("2026-09-21")).toBe(
      'notifications.text.overdueSince {"key":"WEB-1","date":"21.09.2026"}',
    )
  })
})

// The real German texts, for the wording.
const de = i18n.getFixedT("de")

const near: NotificationBudget = {
  threshold: 80,
  budget_minutes: 6000,
  month: null,
  runs_out_on: "2026-11-12",
  forecast_minutes: null,
}

const budgetBase: NotificationRead = {
  ...base,
  kind: "budget",
  actor: null,
  project: {
    id: "p1",
    key: "AR",
    name: "ACME Relaunch",
    color: "teal",
    is_template: false,
  },
  task: null,
  budget: near,
}

describe("budget notifications", () => {
  it("say how much of the budget is used", () => {
    expect(notificationText(de, budgetBase, now)).toBe(
      "Budget von ACME Relaunch zu 80 % verbraucht", // de-DE: "80 %"
    )
    const usedUp = {
      ...budgetBase,
      budget: { ...near, threshold: 100, runs_out_on: null },
    }
    expect(notificationText(de, usedUp, now)).toBe(
      "Budget von ACME Relaunch aufgebraucht",
    )
  })

  it("show the forecast below, as the project's header does", () => {
    expect(notificationContext(de, budgetBase)).toBe(
      "Reicht bei aktuellem Tempo bis ca. 12.11.2026",
    )
    // A monthly budget: the month's likely usage, and when it runs out.
    const monthly = {
      ...budgetBase,
      budget: {
        threshold: 80,
        budget_minutes: 2400,
        month: "2026-10-01",
        runs_out_on: "2026-10-24",
        forecast_minutes: 3120,
      },
    }
    expect(notificationContext(de, monthly)).toBe(
      "Voraussichtlich 52:00 h von 40:00 h im Oktober, aufgebraucht ca. am 24.10.",
    )
    // Used up, no forecast: the project's name.
    const usedUp = {
      ...budgetBase,
      budget: { ...near, threshold: 100, runs_out_on: null },
    }
    expect(notificationContext(de, usedUp)).toBe("ACME Relaunch")
  })
})

const own: NotificationPlan = {
  week: "2026-10-26",
  planned_minutes: 3120,
  capacity_minutes: 2400,
  conflict_count: null,
}

const planBase: NotificationRead = {
  ...base,
  kind: "plan_conflicts",
  actor: null,
  project: null,
  task: null,
  plan: own,
}

describe("the plan's conflicts", () => {
  it("name the week, your own load and, for admins, how many conflicts", () => {
    expect(notificationText(de, planBase, now)).toBe(
      "KW 44: Du bist mit 52:00 / 40:00 h verplant",
    )
    const all = (count: number) => ({
      ...planBase,
      plan: {
        ...own,
        planned_minutes: null,
        capacity_minutes: null,
        conflict_count: count,
      },
    })
    expect(notificationText(de, all(3), now)).toBe("KW 44: 3 Konflikte im Plan")
    expect(notificationText(de, all(1), now)).toBe("KW 44: 1 Konflikt im Plan")
    const both = { ...planBase, plan: { ...own, conflict_count: 3 } }
    expect(notificationText(de, both, now)).toBe(
      "KW 44: Du bist mit 52:00 / 40:00 h verplant, insgesamt 3 Konflikte im Plan",
    )
  })

  it("show the week's days below", () => {
    expect(notificationContext(de, planBase)).toBe(
      "Planung · 26.10.2026 – 01.11.2026",
    )
  })
})

describe("reaction notifications", () => {
  it("name the emoji, on a task or in a project chat", () => {
    expect(
      notificationText(t, { ...base, kind: "reaction", reaction: "tada" }, now),
    ).toBe(
      'notifications.text.reaction {"name":"Anna","key":"WEB-1","emoji":"🎉"}',
    )
    expect(
      notificationText(
        t,
        { ...base, kind: "reaction", reaction: "pray", task: null },
        now,
      ),
    ).toBe(
      'notifications.text.reactionChat {"name":"Anna","project":"Website","emoji":"🙏"}',
    )
  })
})
