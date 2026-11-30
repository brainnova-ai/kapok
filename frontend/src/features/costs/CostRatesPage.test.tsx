import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { CostRateRead, UserRead } from "@/api/generated/model"

import { CostRatesPage } from "./CostRatesPage"

type Query<T> = {
  isPending: boolean
  isError: boolean
  isSuccess: boolean
  data: T | undefined
  refetch: () => void
}

const pending = <T,>(): Query<T> => ({
  isPending: true,
  isError: false,
  isSuccess: false,
  data: undefined,
  refetch: vi.fn(),
})
const failed = <T,>(): Query<T> => ({
  isPending: false,
  isError: true,
  isSuccess: false,
  data: undefined,
  refetch: vi.fn(),
})
const loaded = <T,>(data: T): Query<T> => ({
  isPending: false,
  isError: false,
  isSuccess: true,
  data,
  refetch: vi.fn(),
})

const queries = vi.hoisted(() => ({
  me: undefined as unknown,
  users: undefined as unknown,
  rates: undefined as unknown,
}))
const useListUsers = vi.hoisted(() => vi.fn(() => queries.users))

vi.mock("@/api/generated/users/users", () => ({
  useGetMe: () => queries.me,
  useListUsers,
}))
vi.mock("@/api/generated/costs/costs", () => ({
  useListCostRates: () => queries.rates,
  useCreateCostRate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateCostRate: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CostRatesPage />
    </QueryClientProvider>,
  )
}

const user = (name: string, overrides: Partial<UserRead> = {}): UserRead => ({
  id: name,
  name,
  avatar_url: null,
  email: `${name.toLowerCase()}@example.com`,
  role: "member",
  active: true,
  locale: "de",
  keyboard_shortcuts: false,
  ...overrides,
})
const admin = user("Chris", { role: "admin" })

const rate = (userId: string, cents: number): CostRateRead => ({
  id: `rate-${userId}`,
  user: { id: userId, name: userId, avatar_url: null },
  valid_from: "2026-01-01",
  hourly_cost_cents: cents,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
})

describe("CostRatesPage", () => {
  beforeEach(() => {
    queries.me = loaded(admin)
    queries.users = loaded([admin])
    queries.rates = loaded([])
  })

  it("waits for me before deciding who may see the page", () => {
    queries.me = pending()
    renderPage()

    expect(screen.queryByText("Nur für Admins")).toBeNull()
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("offers a retry when me fails, instead of claiming admins only", () => {
    const me = failed<UserRead>()
    queries.me = me
    renderPage()

    expect(screen.queryByText("Nur für Admins")).toBeNull()
    expect(
      screen.getByText("Die Kostensätze konnten nicht geladen werden."),
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Erneut versuchen" }))
    expect(me.refetch).toHaveBeenCalled()
  })

  it("tells members the page is for admins", () => {
    queries.me = loaded(user("Anna"))
    renderPage()

    expect(screen.getByText("Nur für Admins")).toBeVisible()
  })

  it("offers a retry when the rates fail, instead of showing no rates", () => {
    const rates = failed<CostRateRead[]>()
    queries.rates = rates
    renderPage()

    expect(screen.queryByText("Noch keiner")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Erneut versuchen" }))
    expect(rates.refetch).toHaveBeenCalled()
  })

  it("lists people who have left, marked and after the others", () => {
    queries.users = loaded([admin, user("Ben", { active: false }), user("Cem")])
    queries.rates = loaded([rate("Ben", 4500)])
    renderPage()

    expect(useListUsers).toHaveBeenCalledWith(
      { include_inactive: true },
      expect.anything(),
    )
    const [chris, cem, ben] = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row))
    expect(chris?.getByText("Chris")).toBeVisible()
    expect(cem?.getByText("Cem")).toBeVisible()
    expect(cem?.queryByText("Ausgeschieden")).toBeNull()
    expect(ben?.getByText("Ben")).toBeVisible()
    expect(ben?.getByText("Ausgeschieden")).toBeVisible()
    expect(ben?.getByText("45,00 €/h")).toBeVisible()
  })

  it("opens the rate dialog for someone who has left", () => {
    queries.users = loaded([admin, user("Ben", { active: false })])
    renderPage()

    fireEvent.click(
      screen.getByRole("button", { name: "Stundensatz von Ben bearbeiten" }),
    )
    expect(
      screen.getByRole("dialog", { name: "Interner Stundensatz von Ben" }),
    ).toBeVisible()
  })
})
