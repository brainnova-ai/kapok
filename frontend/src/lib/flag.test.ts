import { renderHook } from "@testing-library/react"
import { act } from "react"
import { describe, expect, it } from "vitest"

import { createFlag } from "./flag"

describe("createFlag", () => {
  it("starts with the initial value and keeps what was set", () => {
    const flag = createFlag()
    expect(flag.get()).toBe(false)
    flag.set(true)
    expect(flag.get()).toBe(true)
    expect(createFlag(true).get()).toBe(true)
  })

  it("re-renders hook users on change, and only those of its own flag", () => {
    const flag = createFlag()
    const other = createFlag()
    const { result } = renderHook(() => flag.use())
    expect(result.current).toBe(false)
    act(() => other.set(true))
    expect(result.current).toBe(false)
    act(() => flag.set(true))
    expect(result.current).toBe(true)
  })
})
