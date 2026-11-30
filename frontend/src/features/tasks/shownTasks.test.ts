import { describe, expect, it } from "vitest"

import type { TaskRead, TaskStatus } from "@/api/generated/model"

import { shownTasks, splitSubtasks } from "./TaskList"

function task(
  id: string,
  status: TaskStatus,
  parent: string | null = null,
): TaskRead {
  return { id, status, parent: parent && { id: parent } } as TaskRead
}

const tasks = [
  task("open", "in_progress"),
  task("sub", "done", "open"),
  task("finished", "done"),
]
const none = new Set<never>()

function ids(rows: TaskRead[]): string[] {
  return rows.map((row) => row.id)
}

describe("shownTasks", () => {
  it("leaves out collapsed groups and subtasks of collapsed parents", () => {
    const rows = shownTasks(tasks, {
      flat: false,
      statusFiltered: false,
      toggledGroups: none,
      expanded: none,
    })
    expect(ids(rows)).toEqual(["open"])
  })

  it("adds the subtasks of expanded parents and the groups the user opened", () => {
    const rows = shownTasks(tasks, {
      flat: false,
      statusFiltered: false,
      toggledGroups: new Set<TaskStatus>(["done"]),
      expanded: new Set(["open"]),
      finishedShown: new Set(["open"]),
    })
    expect(ids(rows)).toEqual(["open", "sub", "finished"])
  })

  it("folds an open task's finished subtasks away until they're shown", () => {
    const rows = shownTasks(
      [
        ...tasks,
        task("todo", "not_started", "open"),
        task("dropped", "closed", "open"),
      ],
      {
        flat: false,
        statusFiltered: false,
        toggledGroups: none,
        expanded: new Set(["open"]),
      },
    )
    expect(ids(rows)).toEqual(["open", "todo"])
  })

  it("lists matching subtasks flat, once, and opens finished groups of a status filter", () => {
    const rows = shownTasks(tasks, {
      flat: true,
      statusFiltered: true,
      toggledGroups: none,
      expanded: new Set(["open"]),
    })
    expect(ids(rows).sort()).toEqual(["finished", "open", "sub"])
  })
})

describe("splitSubtasks", () => {
  const subtasks = [task("a", "done", "p"), task("b", "in_progress", "p")]

  it("folds the finished ones under an open task", () => {
    const { shown, folded } = splitSubtasks(
      task("p", "in_progress"),
      subtasks,
      false,
    )
    expect([ids(shown), ids(folded)]).toEqual([["b"], ["a"]])
  })

  it("shows all of them under a finished task, or when asked", () => {
    expect(
      ids(splitSubtasks(task("p", "done"), subtasks, false).shown),
    ).toEqual(["a", "b"])
    expect(
      ids(splitSubtasks(task("p", "in_progress"), subtasks, true).shown),
    ).toEqual(["a", "b"])
  })
})
