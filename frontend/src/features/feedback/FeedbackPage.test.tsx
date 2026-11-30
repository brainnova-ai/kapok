import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { FeedbackRead } from "@/api/generated/model"

import { FeedbackPage } from "./FeedbackPage"

const list = vi.hoisted(() => ({ current: undefined as unknown }))

vi.mock("@/api/generated/feedback/feedback", () => ({
  useListFeedback: () => list.current,
  getListFeedbackQueryKey: () => ["/api/feedback"],
}))
vi.mock("@/api/generated/tasks/tasks", () => ({
  useUpdateTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))

const loaded = (data: FeedbackRead[]) => ({
  isPending: false,
  isError: false,
  data,
  refetch: vi.fn(),
})

const item = (
  title: string,
  overrides: Partial<FeedbackRead> = {},
  task: Partial<FeedbackRead["task"]> = {},
): FeedbackRead => ({
  id: title,
  kind: "bug",
  page_path: "/customers",
  element_key: null,
  element_label: "Zeile „Globex“",
  created_at: "2026-11-04T10:00:00Z",
  created_by: { id: "u1", name: "Anna", avatar_url: null },
  task: {
    id: `task-${title}`,
    key: `KF-${title.length}`,
    title,
    status: "not_started",
    archived_at: null,
    assignees: [],
    ...task,
  },
  ...overrides,
})

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedbackPage />
    </QueryClientProvider>,
  )
}

function shownTitles() {
  return screen
    .queryAllByRole("row")
    .slice(1)
    .map(
      (row) =>
        within(row).getAllByRole("cell")[1]?.querySelector("a")?.textContent,
    )
}

describe("FeedbackPage", () => {
  beforeEach(() => {
    list.current = loaded([
      item("Offen"),
      item("Erledigt", {}, { status: "done" }),
      item("Archiviert", {}, { archived_at: "2026-11-04T11:00:00Z" }),
      item("Idee", { kind: "change", element_label: null }),
    ])
  })

  it("shows open, not archived feedback with where it was given", () => {
    renderPage()

    expect(shownTitles()).toEqual(["Offen", "Idee"])
    expect(screen.getByText("Ganze Seite")).toBeVisible()
    expect(screen.getAllByText("Zeile „Globex“")[0]).toBeVisible()
  })

  it("explains how to give feedback when there is none", () => {
    list.current = loaded([])
    renderPage()

    expect(screen.getByText("Hier ist nichts")).toBeVisible()
  })
})
