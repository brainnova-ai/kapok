import { describe, expect, it } from "vitest"

import type { TaskRead, UserRef } from "@/api/generated/model"

import { canUndo, undoRequests } from "./bulk"

const anna: UserRef = { id: "anna", name: "Anna", avatar_url: null }
const ben: UserRef = { id: "ben", name: "Ben", avatar_url: null }

function task(id: string, fields: Partial<TaskRead> = {}): TaskRead {
  return {
    id,
    status: "not_started",
    due_date: null,
    billable: null,
    assignees: [],
    ...fields,
  } as TaskRead
}

describe("undoRequests", () => {
  it("puts back each task's own status, one request per old value", () => {
    const tasks = [
      task("a", { status: "not_started" }),
      task("b", { status: "in_progress" }),
      task("c", { status: "not_started" }),
    ]
    expect(undoRequests(tasks, { status: "done" })).toEqual([
      { task_ids: ["a", "c"], status: "not_started" },
      { task_ids: ["b"], status: "in_progress" },
    ])
  })

  it("restores due dates and billable, null included", () => {
    const tasks = [
      task("a", { due_date: "2026-10-20", billable: false }),
      task("b"),
    ]
    expect(undoRequests(tasks, { due_date: null })).toEqual([
      { task_ids: ["a"], due_date: "2026-10-20" },
      { task_ids: ["b"], due_date: null },
    ])
    expect(undoRequests(tasks, { billable: true })).toEqual([
      { task_ids: ["a"], billable: false },
      { task_ids: ["b"], billable: null },
    ])
  })

  it("puts each task's category back", () => {
    const tasks = [
      task("a", { category_id: "sales" }),
      task("b", { category_id: null }),
    ]
    expect(undoRequests(tasks, { category_id: "rnd" })).toEqual([
      { task_ids: ["a"], category_id: "sales" },
      { task_ids: ["b"], category_id: null },
    ])
  })

  it("only undoes assignee changes where they changed something", () => {
    const tasks = [
      task("a", { assignees: [anna] }),
      task("b", { assignees: [ben] }),
    ]
    expect(undoRequests(tasks, { add_assignee_ids: ["anna"] })).toEqual([
      { task_ids: ["b"], remove_assignee_ids: ["anna"] },
    ])
    expect(undoRequests(tasks, { remove_assignee_ids: ["anna"] })).toEqual([
      { task_ids: ["a"], add_assignee_ids: ["anna"] },
    ])
  })
})

describe("canUndo", () => {
  const active = new Set(["anna"])

  it("allows undoing changes that don't remove a former teammate", () => {
    expect(canUndo({ status: "done" }, active)).toBe(true)
    expect(canUndo({ add_assignee_ids: ["ben"] }, active)).toBe(true)
    expect(canUndo({ remove_assignee_ids: ["anna"] }, active)).toBe(true)
  })

  it("refuses to undo removing someone who isn't active", () => {
    expect(canUndo({ remove_assignee_ids: ["ben"] }, active)).toBe(false)
  })
})
