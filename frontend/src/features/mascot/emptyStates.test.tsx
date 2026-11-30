import { act, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TaskStatus } from "@/api/generated/model"
import { NotFoundPage } from "@/features/errors/NotFoundPage"
import { AllRead } from "@/features/notifications/NotificationBell"
import { SearchNoResults } from "@/features/search/SearchNoResults"
import { BoardColumnEmpty } from "@/features/tasks/BoardColumnEmpty"
import { MyWorkEmpty } from "@/features/tasks/MyWorkEmpty"
import { showsAllOpen } from "@/features/tasks/MyWorkPage"
import { FavoritesEmpty } from "@/features/views/FavoritesEmpty"

import { reloadMascotSettings, setMascotSettings } from "./preference"

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
    to,
  }: {
    children: ReactNode
    className?: string
    to: string
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))
vi.mock("@/features/time/TimeEntryFormDialog", () => ({
  TimeEntryFormDialog: ({ open }: { open: boolean }) =>
    open ? <div role="dialog">Zeit erfassen</div> : null,
}))
// The bell's own data hooks aren't needed for its empty state.
vi.mock("@/api/generated/notifications/notifications", () => ({}))

afterEach(() => {
  localStorage.clear()
  reloadMascotSettings()
})

const sloth = (container: HTMLElement) =>
  container.querySelector('[data-slot="sloth"]')

/** Renders, checks Fauli is there, then that only he leaves with "Nur Erfolge". */
function expectFauliOnlyWhenAmbient(container: HTMLElement, text: string) {
  expect(sloth(container)).not.toBeNull()
  act(() => setMascotSettings({ mascot: "successes" }))
  expect(sloth(container)).toBeNull()
  expect(screen.getByText(text, { exact: false })).toBeInTheDocument()
}

describe("My work all done", () => {
  it("shows Fauli and the actions, and the text without him", () => {
    const onShowDone = vi.fn()
    const { container } = render(<MyWorkEmpty onShowDone={onShowDone} />)
    expect(screen.getByText("Alles erledigt.")).toBeInTheDocument()
    expect(screen.getByText(/Fauli wird wach/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Erledigte anzeigen" }))
    expect(onShowDone).toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Zeit eintragen" }))
    expect(screen.getByRole("dialog")).toBeInTheDocument()

    expectFauliOnlyWhenAmbient(container, "Zeit zum Abhängen.")
    expect(screen.queryByText(/Fauli/)).toBeNull()
  })

  it("is only for the unfiltered open list", () => {
    expect(showsAllOpen({})).toBe(true)
    expect(showsAllOpen({ status: "open" })).toBe(true)
    expect(showsAllOpen({ status: "done" })).toBe(false)
    expect(showsAllOpen({ due: "today" })).toBe(false)
    expect(showsAllOpen({ blocked: true })).toBe(false)
  })
})

describe("board column", () => {
  it("has Fauli only in the column it's given", () => {
    const { container } = render(
      <BoardColumnEmpty status={TaskStatus.closed} withFauli />,
    )
    expect(screen.getByText(/Noch nichts abgeschlossen\./)).toBeInTheDocument()
    expectFauliOnlyWhenAmbient(container, "Noch nichts abgeschlossen.")
  })

  it("is just text elsewhere", () => {
    const { container } = render(
      <BoardColumnEmpty status={TaskStatus.done} withFauli={false} />,
    )
    expect(screen.getByText("Hier ist gerade nichts.")).toBeInTheDocument()
    expect(sloth(container)).toBeNull()
  })
})

describe("other empty states", () => {
  it("notifications: all read", () => {
    const { container } = render(<AllRead />)
    expectFauliOnlyWhenAmbient(container, "Alles gelesen.")
  })

  it("search: names the query", () => {
    const { container } = render(<SearchNoResults query="Rechnung Q3" />)
    expect(
      screen.getByText("Keine Treffer für „Rechnung Q3“."),
    ).toBeInTheDocument()
    expectFauliOnlyWhenAmbient(container, "Versuch es mit weniger Wörtern.")
  })

  it("favorites: links to My work", () => {
    const { container } = render(<FavoritesEmpty />)
    expect(
      screen.getByRole("link", { name: "Zu Meine Arbeit" }),
    ).toHaveAttribute("href", "/my-work")
    expectFauliOnlyWhenAmbient(container, "Noch keine Favoriten.")
  })

  it("404: hangs out elsewhere, or says what's missing", () => {
    const { container, unmount } = render(<NotFoundPage />)
    expect(
      screen.getByRole("link", { name: "Zurück zu Meine Arbeit" }),
    ).toBeInTheDocument()
    expectFauliOnlyWhenAmbient(container, "Diese Seite hängt woanders ab.")
    unmount()

    render(<NotFoundPage title="Diese Aufgabe gibt es nicht." />)
    expect(screen.getByText("Diese Aufgabe gibt es nicht.")).toBeInTheDocument()
    expect(screen.queryByText("Diese Seite hängt woanders ab.")).toBeNull()
  })
})
