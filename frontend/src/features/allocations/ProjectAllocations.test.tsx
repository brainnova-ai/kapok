import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type {
  AllocationRead,
  ProjectRef,
  UserRead,
} from "@/api/generated/model"

import { ProjectAllocations } from "./ProjectAllocations"

const queries = vi.hoisted(() => ({ allocations: undefined as unknown }))
const update = vi.hoisted(() => ({ mutateAsync: vi.fn(), isPending: false }))
const create = vi.hoisted(() => ({ mutateAsync: vi.fn(), isPending: false }))

vi.mock("@/api/generated/allocations/allocations", () => ({
  useListAllocations: () => queries.allocations,
  useCreateAllocation: () => create,
  useUpdateAllocation: () => update,
}))
vi.mock("@/api/generated/users/users", () => ({
  useListUsers: () => ({ data: [anna] }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

// Each navigation has its own history entry (its key).
const location = vi.hoisted(() => ({
  hash: "",
  href: "/projects/WR",
  state: { __TSR_key: "first", __TSR_index: 0 },
}))
vi.mock("@tanstack/react-router", () => ({
  useLocation: ({ select }: { select: (at: typeof location) => unknown }) =>
    select(location),
}))

const anna: UserRead = {
  id: "anna",
  name: "Anna",
  avatar_url: null,
  email: "anna@example.com",
  role: "member",
  active: true,
  locale: "de",
  keyboard_shortcuts: false,
}

const project: ProjectRef & { archived_at: string | null } = {
  id: "p1",
  key: "WR",
  name: "Website-Relaunch",
  color: "teal",
  is_template: false,
  archived_at: null,
}

const allocation = (
  id: string,
  overrides: Partial<AllocationRead> = {},
): AllocationRead => ({
  id,
  project,
  user: null,
  minutes_per_week: 960,
  starts_on: "2027-01-04",
  ends_on: "2027-03-26",
  note: "",
  archived_at: null,
  created_at: "2026-10-15T08:00:00Z",
  ...overrides,
})

function loaded(data: AllocationRead[]) {
  return { data, isError: false, refetch: vi.fn() }
}

function renderSection(overrides: Partial<typeof project> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectAllocations project={{ ...project, ...overrides }} />
    </QueryClientProvider>,
  )
}

describe("ProjectAllocations", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queries.allocations = loaded([])
    location.hash = ""
    location.state = { __TSR_key: "first", __TSR_index: 0 }
  })

  it("explains what a reservation is and offers to add one", () => {
    renderSection()

    expect(
      screen.getByRole("heading", { name: "Reservierungen" }),
    ).toBeVisible()
    expect(
      screen.getByText(/Geplante Zeit für Arbeit, für die es noch keine/),
    ).toBeVisible()
    expect(screen.queryByRole("table")).toBeNull()

    fireEvent.click(
      screen.getByRole("button", { name: "Reservierung anlegen" }),
    )
    const dialog = screen.getByRole("dialog", { name: "Reservierung anlegen" })
    expect(within(dialog).getByText("Website-Relaunch")).toBeVisible()
  })

  it("lists the person or someone, the hours per week, the period and the note", () => {
    queries.allocations = loaded([
      allocation("a1", {
        user: { id: anna.id, name: anna.name, avatar_url: null },
        minutes_per_week: 990,
        note: "Phase 2",
      }),
      allocation("a2", { starts_on: "2027-04-05", ends_on: "2027-04-05" }),
    ])
    renderSection()

    const [first, second] = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row))
    expect(first?.getByText("Anna")).toBeVisible()
    expect(first?.getByText("16:30 h")).toBeVisible()
    expect(first?.getByText("04.01.2027 – 26.03.2027")).toBeVisible()
    expect(first?.getByText("Phase 2")).toBeVisible()
    expect(second?.getByText("Jemand")).toBeVisible()
    expect(second?.getByText("16:00 h")).toBeVisible()
    expect(second?.getByText("05.04.2027")).toBeVisible()
  })

  it("takes no new ones on an archived project, and none at all on a template", () => {
    renderSection({ archived_at: "2026-10-01T08:00:00Z" })
    expect(
      screen.getByRole("heading", { name: "Reservierungen" }),
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Reservierung anlegen" }),
    ).toBeNull()

    const { container } = renderSection({ is_template: true })
    expect(container).toBeEmptyDOMElement()
  })

  it("scrolls into view when a link names it (the planning's)", () => {
    const scroll = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => {})
    renderSection().unmount()
    expect(scroll).not.toHaveBeenCalled()

    location.hash = "reservations"
    const { rerender } = renderSection()
    expect(scroll).toHaveBeenCalledOnce()
    expect(scroll.mock.contexts[0]).toHaveAttribute("id", "reservations")

    // Not again for the same navigation (a refetch, another render) ...
    const client = new QueryClient()
    const section = () => (
      <QueryClientProvider client={client}>
        <ProjectAllocations project={project} />
      </QueryClientProvider>
    )
    rerender(section())
    expect(scroll).toHaveBeenCalledOnce()
    // ... but for the link followed again on the open page.
    location.state = { __TSR_key: "second", __TSR_index: 1 }
    rerender(section())
    expect(scroll).toHaveBeenCalledTimes(2)
    scroll.mockRestore()
  })

  it("offers a retry when the reservations fail to load", () => {
    const failed = { data: undefined, isError: true, refetch: vi.fn() }
    queries.allocations = failed
    renderSection()

    expect(
      screen.getByText("Die Reservierungen konnten nicht geladen werden."),
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Erneut versuchen" }))
    expect(failed.refetch).toHaveBeenCalled()
  })

  it("saves a change from the dialog", async () => {
    const reservation = allocation("a1", {
      user: { id: anna.id, name: anna.name, avatar_url: null },
    })
    queries.allocations = loaded([reservation])
    update.mutateAsync.mockResolvedValue(reservation)
    renderSection()

    fireEvent.click(
      screen.getByRole("button", {
        name: "Aktionen für die Reservierung: Anna, 04.01.2027 – 26.03.2027",
      }),
    )
    fireEvent.click(await screen.findByRole("menuitem", { name: "Bearbeiten" }))
    const dialog = await screen.findByRole("dialog", {
      name: "Reservierung bearbeiten",
    })
    fireEvent.change(within(dialog).getByLabelText("Stunden pro Woche"), {
      target: { value: "7,5" },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }))

    await waitFor(() =>
      expect(update.mutateAsync).toHaveBeenCalledWith({
        allocationId: "a1",
        data: {
          user_id: "anna",
          minutes_per_week: 450,
          starts_on: "2027-01-04",
          ends_on: "2027-03-26",
          note: "",
        },
      }),
    )
    expect(toast.success).toHaveBeenCalledWith("Reservierung gespeichert.")
  })

  it("deletes one with an undo in the toast", async () => {
    const reservation = allocation("a1")
    queries.allocations = loaded([reservation])
    update.mutateAsync.mockResolvedValue(reservation)
    renderSection()

    fireEvent.click(
      screen.getByRole("button", {
        name: "Aktionen für die Reservierung: Jemand, 04.01.2027 – 26.03.2027",
      }),
    )
    fireEvent.click(await screen.findByRole("menuitem", { name: "Löschen" }))

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Reservierung gelöscht.",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Rückgängig" }),
        }),
      ),
    )
    expect(update.mutateAsync).toHaveBeenCalledWith({
      allocationId: "a1",
      data: { archived: true },
    })
  })
})
