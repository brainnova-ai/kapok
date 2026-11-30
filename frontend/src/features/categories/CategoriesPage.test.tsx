import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { CategoryRead } from "@/api/generated/model"

import { CategoriesPage } from "./CategoriesPage"

const loaded = <T,>(data: T) => ({
  isPending: false,
  isError: false,
  data,
  refetch: vi.fn(),
})

const queries = vi.hoisted(() => ({
  me: undefined as unknown,
  categories: undefined as unknown,
}))
const mutations = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }))

vi.mock("@/api/generated/users/users", () => ({
  useGetMe: () => queries.me,
}))
vi.mock("@/api/generated/categories/categories", () => ({
  useListCategories: () => queries.categories,
  useCreateCategory: () => ({
    mutateAsync: mutations.create,
    isPending: false,
  }),
  useUpdateCategory: () => ({
    mutateAsync: mutations.update,
    isPending: false,
  }),
  getListCategoriesQueryKey: () => ["/api/categories"],
}))

const category = (name: string, archived = false): CategoryRead => ({
  id: name,
  name,
  archived_at: archived ? "2026-11-01T10:00:00Z" : null,
})

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CategoriesPage />
    </QueryClientProvider>,
  )
}

describe("CategoriesPage", () => {
  beforeEach(() => {
    mutations.create.mockReset()
    mutations.update.mockReset()
    queries.me = loaded({ id: "me", role: "admin" })
    queries.categories = loaded([
      category("intern", true),
      category("R&D Automation"),
      category("Sales"),
    ])
  })

  it("lists the active ones first and archives one", async () => {
    mutations.update.mockResolvedValue(category("Sales", true))
    renderPage()

    const rows = screen.getAllByRole("row").slice(1)
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent),
    ).toEqual(["R&D Automation", "Sales", "internArchiviert"])
    fireEvent.click(screen.getByRole("button", { name: "Sales archivieren" }))
    await waitFor(() =>
      expect(mutations.update).toHaveBeenCalledWith({
        categoryId: "Sales",
        data: { archived: true },
      }),
    )
  })

  it("adds one", async () => {
    mutations.create.mockResolvedValue(category("Sales"))
    renderPage()

    fireEvent.click(
      screen.getByRole("button", { name: "Kategorie hinzufügen" }),
    )
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "  Marketing " },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Hinzufügen" }))
    await waitFor(() =>
      expect(mutations.create).toHaveBeenCalledWith({
        data: { name: "Marketing" },
      }),
    )
  })

  it("is for admins only", () => {
    queries.me = loaded({ id: "me", role: "member" })
    renderPage()
    expect(screen.getByText("Kategorien verwalten nur Admins.")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Kategorie hinzufügen" }),
    ).toBeNull()
  })
})
