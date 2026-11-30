import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { SavedViewRead } from "@/api/generated/model"

import { FavoriteFiltersButton } from "./FavoriteFiltersButton"
import type { ViewSearch } from "./views"

const views = vi.hoisted(() => ({ data: [] as SavedViewRead[] }))
const create = vi.hoisted(() => ({ mutateAsync: vi.fn(), isPending: false }))
vi.mock("@/api/generated/views/views", () => ({
  getListViewsQueryKey: () => ["/api/views"],
  useListViews: () => views,
  useCreateView: () => create,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const leaOpen: SavedViewRead = {
  id: "v1",
  page: "project",
  project: null,
  name: "Lea offen",
  filters: { assignee: "lea", status: "open" },
}

function renderButton(search: ViewSearch) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FavoriteFiltersButton page="project" projectId="p1" search={search} />
    </QueryClientProvider>,
  )
}

const star = () => screen.getByRole("button", { name: "Als Favorit speichern" })

describe("FavoriteFiltersButton", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    views.data = [leaOpen]
  })

  it("names the saved favorite the filters belong to", async () => {
    renderButton({ assignee: "lea", status: "open", view: "list" })
    fireEvent.focus(star())
    expect(await screen.findByText("Favorit: Lea offen")).toBeInTheDocument()
  })

  it("saves the current filters under a name right away", async () => {
    create.mutateAsync.mockResolvedValue({
      ...leaOpen,
      id: "v2",
      name: "Board",
    })
    renderButton({ blocked: true, view: "board" })
    fireEvent.click(star())
    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: " Board " },
    })
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }))
    await waitFor(() =>
      expect(create.mutateAsync).toHaveBeenCalledWith({
        data: {
          page: "project",
          project_id: "p1",
          name: "Board",
          filters: { blocked: true, view: "board" },
        },
      }),
    )
  })
})
