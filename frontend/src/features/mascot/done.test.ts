import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { TaskStatus } from "@/api/generated/model"

import {
  doneJustNow,
  doneSummary,
  hideDoneDrop,
  isDoneMoment,
  markDoneNow,
  showDoneDrop,
  unmarkDone,
  useDoneDrop,
} from "./done"

const { not_started, in_progress, done, closed } = TaskStatus

afterEach(() => hideDoneDrop())

describe("isDoneMoment", () => {
  it("is a change to Done from anything else", () => {
    expect(isDoneMoment(in_progress, done)).toBe(true)
    expect(isDoneMoment(not_started, done)).toBe(true)
    expect(isDoneMoment(closed, done)).toBe(true)
  })

  it("is not Closed, nor Done again", () => {
    expect(isDoneMoment(in_progress, closed)).toBe(false)
    expect(isDoneMoment(done, done)).toBe(false)
    expect(isDoneMoment(done, in_progress)).toBe(false)
  })
})

describe("doneSummary", () => {
  const task = (id: string, status: TaskStatus) => ({ id, status })

  it("counts what is still open, without the done task", () => {
    expect(
      doneSummary(task("a", not_started), [
        task("a", not_started),
        task("b", in_progress),
        task("c", not_started),
        task("d", done),
      ]),
    ).toEqual({ openLeft: 2, groupEmptied: false })
  })

  it("notices when the last task In progress got done", () => {
    expect(
      doneSummary(task("a", in_progress), [task("b", not_started)]),
    ).toEqual({ openLeft: 1, groupEmptied: true })
    expect(doneSummary(task("a", in_progress), [])).toEqual({
      openLeft: 0,
      groupEmptied: true,
    })
  })

  it("keeps the group when others are still In progress", () => {
    expect(
      doneSummary(task("a", in_progress), [
        task("a", in_progress),
        task("b", in_progress),
      ]),
    ).toEqual({ openLeft: 1, groupEmptied: false })
  })

  it("never calls it emptied when the task wasn't In progress", () => {
    expect(doneSummary(task("a", not_started), [])).toEqual({
      openLeft: 0,
      groupEmptied: false,
    })
  })
})

describe("doneJustNow", () => {
  it("is true for a moment after a Done change, for that task only", () => {
    markDoneNow("a", 10_000)
    expect(doneJustNow("a", 10_500)).toBe(true)
    expect(doneJustNow("b", 10_500)).toBe(false)
    expect(doneJustNow("a", 12_000)).toBe(false)
  })

  it("is false once the mark is taken back", () => {
    markDoneNow("a", 10_000)
    unmarkDone("b")
    expect(doneJustNow("a", 10_500)).toBe(true)
    unmarkDone("a")
    expect(doneJustNow("a", 10_500)).toBe(false)
  })
})

describe("useDoneDrop", () => {
  it("shows a drop, restarts it with a new id and hides it", () => {
    const { result } = renderHook(() => useDoneDrop())
    expect(result.current).toBeNull()
    act(() => showDoneDrop(false))
    const first = result.current
    expect(first).toMatchObject({ groupEmptied: false })
    act(() => showDoneDrop(true))
    expect(result.current).toMatchObject({ groupEmptied: true })
    expect(result.current?.id).not.toBe(first?.id)
    // The first drop's timer doesn't end the second one.
    act(() => hideDoneDrop(first?.id))
    expect(result.current).not.toBeNull()
    act(() => hideDoneDrop())
    expect(result.current).toBeNull()
  })
})
