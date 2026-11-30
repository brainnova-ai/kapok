import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { Hint } from "@/components/Hint"
import { TooltipProvider } from "@/components/ui/tooltip"

function renderHint(ui: React.ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>)
}

describe("Hint", () => {
  it("shows its label on focus, keeping the element as it is", async () => {
    renderHint(
      <Hint label="Bearbeiten">
        <button type="button" aria-label="Anna bearbeiten" className="x">
          ✎
        </button>
      </Hint>,
    )
    const button = screen.getByRole("button", { name: "Anna bearbeiten" })
    expect(button).toHaveClass("x")
    expect(button).toHaveTextContent("✎")
    expect(button).not.toHaveAttribute("title")
    fireEvent.focus(button)
    expect(await screen.findByText("Bearbeiten")).toBeInTheDocument()
  })

  it("is only the element without a label", () => {
    renderHint(
      <Hint label="">
        <span>Text</span>
      </Hint>,
    )
    expect(screen.getByText("Text")).toBeInTheDocument()
  })

  it("stays away from text that isn't cut short", () => {
    renderHint(
      <Hint label="Ein langer Titel" whenCut>
        <a href="/x">Ein langer Titel</a>
      </Hint>,
    )
    fireEvent.focus(screen.getByRole("link"))
    // happy-dom lays nothing out: no text is ever cut there.
    expect(screen.queryAllByText("Ein langer Titel")).toHaveLength(1)
  })
})
