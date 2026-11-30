import { render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ErrorPage } from "./ErrorPage"

describe("ErrorPage", () => {
  const reload = vi.fn()

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      reload,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    reload.mockReset()
    sessionStorage.clear()
  })

  it("offers to reload after an error", () => {
    render(<ErrorPage error={new Error("x is undefined")} />)
    expect(screen.getByText("Da ist etwas schiefgegangen.")).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
    screen.getByRole("button", { name: "Neu laden" }).click()
    expect(reload).toHaveBeenCalledOnce()
  })

  it("reloads by itself when a page's code is from before a deploy", () => {
    render(
      <ErrorPage
        error={
          new TypeError(
            "Failed to fetch dynamically imported module: /assets/x.js",
          )
        }
      />,
    )
    expect(
      screen.getByText("Es gibt eine neue Version von kapok."),
    ).toBeInTheDocument()
    expect(reload).toHaveBeenCalledOnce()
  })
})
