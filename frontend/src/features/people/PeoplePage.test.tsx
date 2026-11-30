import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { UserRead } from "@/api/generated/model"

import { PeoplePage } from "./PeoplePage"

type Query<T> = {
  isPending: boolean
  isError: boolean
  data: T | undefined
  refetch: () => void
}

const pending = <T,>(): Query<T> => ({
  isPending: true,
  isError: false,
  data: undefined,
  refetch: vi.fn(),
})
const loaded = <T,>(data: T): Query<T> => ({
  isPending: false,
  isError: false,
  data,
  refetch: vi.fn(),
})

const queries = vi.hoisted(() => ({
  me: undefined as unknown,
  users: undefined as unknown,
}))
const mutations = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
}))

const instance = vi.hoisted(() => ({
  signInDomain: "example.com" as string | null,
}))
vi.mock("@/lib/instance", () => ({
  useInstance: () => ({
    signInDomain: instance.signInDomain,
    mailSender: null,
  }),
}))

vi.mock("@/api/generated/users/users", () => ({
  useGetMe: () => queries.me,
  useListUsers: () => queries.users,
  useCreateUser: () => ({ mutateAsync: mutations.create, isPending: false }),
  useUpdateUser: () => ({ mutateAsync: mutations.update, isPending: false }),
  getListUsersQueryKey: () => ["/api/users"],
  getGetMeQueryKey: () => ["/api/users/me"],
}))

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PeoplePage />
    </QueryClientProvider>,
  )
}

const person = (name: string, overrides: Partial<UserRead> = {}): UserRead => ({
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
const chris = person("Chris", { role: "admin" })

describe("PeoplePage", () => {
  beforeEach(() => {
    mutations.create.mockReset()
    mutations.update.mockReset()
    queries.me = loaded(chris)
    queries.users = loaded([chris])
    instance.signInDomain = "example.com"
  })

  it("waits for me before deciding who may see the page", () => {
    queries.me = pending()
    renderPage()

    expect(screen.queryByText("Nur für Admins")).toBeNull()
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("tells members the page is for admins", () => {
    queries.me = loaded(person("Anna"))
    renderPage()

    expect(screen.getByText("Nur für Admins")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Person hinzufügen" }),
    ).toBeNull()
  })

  it("lists deactivated people after the others, and you without a way out", () => {
    queries.users = loaded([
      person("Ben", { active: false }),
      chris,
      person("Cem"),
    ])
    renderPage()

    const rows = screen.getAllByRole("row").slice(1)
    expect(rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent))
      // The avatar shows the initial.
      .toEqual(["CChris(du)", "CCem", "BBenDeaktiviert"])
    const [me, , ben] = rows.map((row) => within(row))
    expect(me?.getByText("Admin")).toBeVisible()
    expect(me?.queryByRole("button", { name: /deaktivieren/ })).toBeNull()
    expect(
      ben?.getByRole("button", { name: "Ben wieder aktivieren" }),
    ).toBeVisible()
  })

  it("deactivates only after confirming", async () => {
    queries.users = loaded([chris, person("Cem")])
    mutations.update.mockResolvedValue(person("Cem", { active: false }))
    renderPage()

    fireEvent.click(screen.getByRole("button", { name: "Cem deaktivieren" }))
    expect(mutations.update).not.toHaveBeenCalled()
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByText("Cem deaktivieren?")).toBeVisible()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Deaktivieren" }),
    )

    await waitFor(() =>
      expect(mutations.update).toHaveBeenCalledWith({
        userId: "Cem",
        data: { active: false },
      }),
    )
  })

  it("reactivates in one click", async () => {
    queries.users = loaded([chris, person("Ben", { active: false })])
    mutations.update.mockResolvedValue(person("Ben"))
    renderPage()

    fireEvent.click(
      screen.getByRole("button", { name: "Ben wieder aktivieren" }),
    )

    await waitFor(() =>
      expect(mutations.update).toHaveBeenCalledWith({
        userId: "Ben",
        data: { active: true },
      }),
    )
  })

  it("adds someone with an address of the team's domain only", async () => {
    mutations.create.mockResolvedValue(person("Dana"))
    renderPage()

    fireEvent.click(screen.getByRole("button", { name: "Person hinzufügen" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText("E-Mail-Adresse"), {
      target: { value: "dana@gmail.com" },
    })
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: " Dana " },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Hinzufügen" }))

    expect(
      await within(dialog).findByText("Gib eine Adresse mit @example.com ein."),
    ).toBeVisible()
    expect(mutations.create).not.toHaveBeenCalled()

    fireEvent.change(within(dialog).getByLabelText("E-Mail-Adresse"), {
      target: { value: " dana@example.com " },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Hinzufügen" }))

    await waitFor(() =>
      expect(mutations.create).toHaveBeenCalledWith({
        data: { email: "dana@example.com", name: "Dana", role: "member" },
      }),
    )
  })

  it("adds any address without a sign-in domain", async () => {
    // Local development: no Google Workspace to check against.
    instance.signInDomain = null
    mutations.create.mockResolvedValue(person("Dana"))
    renderPage()

    fireEvent.click(screen.getByRole("button", { name: "Person hinzufügen" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText("E-Mail-Adresse"), {
      target: { value: "dana@gmail.com" },
    })
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Dana" },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Hinzufügen" }))

    await waitFor(() =>
      expect(mutations.create).toHaveBeenCalledWith({
        data: { email: "dana@gmail.com", name: "Dana", role: "member" },
      }),
    )
  })

  it("keeps your own role out of the change", async () => {
    mutations.update.mockResolvedValue(chris)
    renderPage()

    fireEvent.click(screen.getByRole("button", { name: "Chris bearbeiten" }))
    const dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByText(
        "Deine eigene Rolle kann nur ein anderer Admin ändern.",
      ),
    ).toBeVisible()
    expect(within(dialog).getByLabelText("E-Mail-Adresse")).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Chris M." },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }))

    await waitFor(() =>
      expect(mutations.update).toHaveBeenCalledWith({
        userId: "Chris",
        data: { name: "Chris M." },
      }),
    )
  })
})
