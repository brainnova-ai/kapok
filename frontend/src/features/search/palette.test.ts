import type { TFunction } from "i18next"
import { describe, expect, it, vi } from "vitest"

import type { ProjectHit, TaskRead } from "@/api/generated/model"

import {
  type Filter,
  paletteMessage,
  previousStep,
  ROOT,
  type Step,
  searchParams,
  searchShortcutKeys,
  shownKinds,
  suggestedTasks,
  suggestsMyTasks,
  toggled,
} from "./palette"

const project: ProjectHit = {
  id: "p1",
  key: "WR",
  name: "Website Relaunch",
  color: "teal",
  is_template: false,
  customer: { id: "c1", name: "ACME" },
}
const timer: Step = { kind: "timer" }
const none: ReadonlySet<Filter> = new Set()

describe("steps", () => {
  it("goes back to the project from a new task's title, else to the start", () => {
    expect(previousStep({ kind: "newTaskTitle", project })).toEqual({
      kind: "newTask",
    })
    expect(previousStep({ kind: "newTask" })).toBe(ROOT)
    expect(previousStep(timer)).toBe(ROOT)
  })
})

describe("filters", () => {
  it("toggles a filter without changing the set it got", () => {
    const mine = toggled(none, "mine")
    expect([...mine]).toEqual(["mine"])
    expect([...toggled(mine, "mine")]).toEqual([])
    expect(none.size).toBe(0)
  })

  it("shows every kind at the start until a type is chosen", () => {
    expect([...shownKinds(ROOT, none)]).toEqual([
      "tasks",
      "projects",
      "customers",
    ])
    expect([...shownKinds(ROOT, new Set(["projects", "customers"]))]).toEqual([
      "projects",
      "customers",
    ])
  })

  it("treats 'Mir zugewiesen' as a task filter", () => {
    expect([...shownKinds(ROOT, new Set(["mine"]))]).toEqual(["tasks"])
    expect([...shownKinds(ROOT, new Set(["mine", "projects"]))]).toEqual([
      "projects",
      "tasks",
    ])
  })

  it("lists what each action's step picks from, whatever the filters", () => {
    const projects: ReadonlySet<Filter> = new Set(["projects"])
    expect([...shownKinds(timer, projects)]).toEqual(["tasks"])
    expect([...shownKinds({ kind: "log" }, projects)]).toEqual(["tasks"])
    expect([...shownKinds({ kind: "newTask" }, none)]).toEqual(["projects"])
    expect(shownKinds({ kind: "newTaskTitle", project }, none).size).toBe(0)
  })
})

describe("searchParams", () => {
  it("asks for my tasks when filtered, and for unfinished ones to time", () => {
    expect(searchParams(ROOT, "rech", none)).toEqual({ q: "rech" })
    expect(searchParams(ROOT, "rech", new Set(["mine"]))).toEqual({
      q: "rech",
      mine: true,
    })
    expect(searchParams(timer, "rech", new Set(["mine"]))).toEqual({
      q: "rech",
      mine: true,
      open_only: true,
    })
    expect(searchParams({ kind: "log" }, "rech", none)).toEqual({ q: "rech" })
  })
})

describe("suggestions", () => {
  it("offers my tasks in the timer and log steps until the search starts", () => {
    for (const typed of ["", "r"]) {
      expect(suggestsMyTasks(timer, typed)).toBe(true)
      expect(suggestsMyTasks({ kind: "log" }, typed)).toBe(true)
      expect(suggestsMyTasks(ROOT, typed)).toBe(false)
      expect(suggestsMyTasks({ kind: "newTask" }, typed)).toBe(false)
    }
    expect(suggestsMyTasks(timer, "re")).toBe(false)
  })

  function task(
    key: string,
    status: TaskRead["status"],
    due_date: string | null,
    fields: Partial<TaskRead> = {},
  ): TaskRead {
    return {
      id: key,
      key,
      title: `Task ${key}`,
      project: {
        id: "p1",
        key: "WR",
        name: "Website",
        color: "teal",
        is_template: false,
      },
      status,
      due_date,
      position: 1,
      ...fields,
    } as TaskRead
  }

  // Thursday, 29 Oct 2026; the week ends on Sunday, 1 Nov.
  const now = new Date(2026, 9, 29, 10)

  it("lists tasks in My work's order, at most eight", () => {
    const hits = suggestedTasks(
      [
        task("WR-1", "in_progress", null),
        task("WR-2", "not_started", "2026-11-02"),
        task("WR-3", "in_progress", "2026-10-20"),
        task("WR-4", "not_started", "2026-10-29"),
        task("WR-5", "paused", "2026-10-28"),
      ],
      now,
    )
    // Overdue, today, later, without a date, then paused: however many
    // tasks are in progress, they can't push what's overdue out of the eight.
    expect(hits.map((hit) => hit.task.key)).toEqual([
      "WR-3",
      "WR-4",
      "WR-2",
      "WR-1",
      "WR-5",
    ])
    expect(hits[0]).toEqual({
      task: { id: "WR-3", key: "WR-3", title: "Task WR-3" },
      project: {
        id: "p1",
        key: "WR",
        name: "Website",
        color: "teal",
        is_template: false,
      },
      status: "in_progress",
      matched: "title",
      snippet: null,
    })
    const many = Array.from({ length: 10 }, (_, i) =>
      task(`WR-${i}`, "not_started", null),
    )
    expect(suggestedTasks(many)).toHaveLength(8)
  })
})

describe("paletteMessage", () => {
  const settled = { typed: "rech", query: "rech", waiting: false, listed: 0 }

  it("says nothing while something is listed", () => {
    expect(paletteMessage({ ...settled, step: ROOT, listed: 2 })).toBeNull()
    expect(
      paletteMessage({ ...settled, step: { kind: "newTaskTitle", project } }),
    ).toBeNull()
  })

  it("asks for two characters in an action's step, not at the start", () => {
    for (const typed of ["", "r"]) {
      const short = { ...settled, typed, query: typed }
      expect(paletteMessage({ ...short, step: timer })).toBe("typeToSearch")
      expect(paletteMessage({ ...short, step: ROOT })).toBeNull()
    }
  })

  it("is searching until the results for the typed text are in", () => {
    expect(paletteMessage({ ...settled, step: ROOT, query: "rec" })).toBe(
      "loading",
    )
    expect(paletteMessage({ ...settled, step: timer, waiting: true })).toBe(
      "loading",
    )
  })

  it("says nothing was found, also at the start where the filters are listed", () => {
    expect(paletteMessage({ ...settled, step: ROOT })).toBe("empty")
    expect(paletteMessage({ ...settled, step: timer })).toBe("empty")
  })
})

describe("searchShortcutKeys", () => {
  const t = ((key: string) =>
    key === "shortcuts.keys.ctrl" ? "Strg" : key) as TFunction
  const agent = vi.spyOn(navigator, "userAgent", "get")

  it("uses the translated Ctrl key, and ⌘ on a Mac whatever the language", () => {
    agent.mockReturnValue("Mozilla/5.0 (Windows NT 10.0)")
    expect(searchShortcutKeys(t)).toEqual(["Strg", "K"])
    agent.mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")
    expect(searchShortcutKeys(t)).toEqual(["⌘", "K"])
  })
})
