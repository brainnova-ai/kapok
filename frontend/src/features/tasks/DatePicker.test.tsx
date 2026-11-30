import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { DatePicker } from "./DatePicker"

describe("DatePicker", () => {
  it("keeps the date when the chosen day is clicked again", () => {
    const onChange = vi.fn()
    render(
      <DatePicker value="2026-11-12" onChange={onChange} label="Fällig" open />,
    )

    // The calendar would clear it; the "x" next to the date does that.
    const chosen = screen
      .getAllByRole("button")
      .find((button) => button.closest("[aria-selected=true]"))
    if (!chosen) throw new Error("no chosen day")
    fireEvent.click(chosen)
    expect(onChange).not.toHaveBeenCalled()

    const other = screen.getByRole("button", { name: /13\. November 2026/ })
    fireEvent.click(other)
    expect(onChange).toHaveBeenCalledWith("2026-11-13")
  })
})
