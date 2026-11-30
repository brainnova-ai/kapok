import { describe, expect, it } from "vitest"

import { type TaskLink, TaskStatus } from "@/api/generated/model"

import { notPickable, openBlockers } from "./blockers"

const link = (id: string, status: TaskStatus): TaskLink => ({
  id,
  key: id.toUpperCase(),
  title: id,
  status,
})

describe("blockers", () => {
  it("only open blockers still block", () => {
    const task = {
      status: TaskStatus.not_started,
      blocked_by: [
        link("a", TaskStatus.done),
        link("b", TaskStatus.in_progress),
        link("c", TaskStatus.closed),
      ],
    }
    expect(openBlockers(task).map((blocker) => blocker.id)).toEqual(["b"])
    expect(
      openBlockers({
        status: TaskStatus.in_progress,
        blocked_by: [link("a", TaskStatus.done)],
      }),
    ).toEqual([])
  })

  it("finished tasks wait on nobody", () => {
    const blocked_by = [link("a", TaskStatus.not_started)]
    expect(openBlockers({ status: TaskStatus.done, blocked_by })).toEqual([])
    expect(openBlockers({ status: TaskStatus.closed, blocked_by })).toEqual([])
  })

  it("can't pick the task itself, its blockers or what waits on it", () => {
    const task = {
      id: "t",
      blocked_by: [link("a", TaskStatus.not_started)],
      blocks: [link("b", TaskStatus.not_started)],
    }
    expect(notPickable(task)).toEqual(["t", "a", "b"])
  })
})
