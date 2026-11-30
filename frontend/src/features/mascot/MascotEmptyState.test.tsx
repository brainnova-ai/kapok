import { act, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { MascotEmptyState } from "./MascotEmptyState"
import { reloadMascotSettings, setMascotSettings } from "./preference"

afterEach(() => {
  localStorage.clear()
  reloadMascotSettings()
})

describe("MascotEmptyState", () => {
  it("shows Fauli with the text, and only the text when ambient is off", () => {
    const { container } = render(
      <MascotEmptyState title="Nichts da" description="Leg los.">
        <button type="button">Neu</button>
      </MascotEmptyState>,
    )
    expect(screen.getByText("Nichts da")).toBeInTheDocument()
    expect(screen.getByText("Leg los.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Neu" })).toBeInTheDocument()
    expect(container.querySelector('[data-slot="sloth"]')).not.toBeNull()

    act(() => setMascotSettings({ mascot: "successes" }))
    expect(container.querySelector('[data-slot="sloth"]')).toBeNull()
    expect(screen.getByText("Nichts da")).toBeInTheDocument()
  })
})
