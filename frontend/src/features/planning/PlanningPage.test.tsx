import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/api/fetcher"
import type {
  DayPlan,
  DayPlanWork,
  Workload,
  WorkloadCapacity,
  WorkloadConflicts,
  WorkloadForecast,
  WorkloadSuggestion,
  WorkloadUnit,
} from "@/api/generated/model"

import { PlanningPage } from "./PlanningPage"
import type { PlanningSearch } from "./planning"

// The popover links to tasks and projects; a plain link avoids setting up a router.
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
    to,
    params,
    hash,
  }: {
    children: ReactNode
    className?: string
    to: string
    params: Record<string, string>
    hash?: string
  }) => (
    <a
      className={className}
      href={`${to.replace(/\$(\w+)/g, (_, name: string) => params[name] ?? "")}${hash ? `#${hash}` : ""}`}
    >
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))

const query = vi.hoisted(() => ({ current: undefined as unknown }))
const dayPlanQuery = vi.hoisted(() => ({ current: undefined as unknown }))
const conflictsQuery = vi.hoisted(() => ({
  current: undefined as unknown,
  enabled: undefined as boolean | undefined,
}))
const forecastData = vi.hoisted(() => ({
  current: undefined as WorkloadForecast | undefined,
}))
vi.mock("@/api/generated/workload/workload", () => ({
  useGetWorkload: () => query.current,
  useGetDayPlan: () => dayPlanQuery.current,
  useGetWorkloadConflicts: (
    _params: unknown,
    options: { query: { enabled: boolean } },
  ) => {
    conflictsQuery.enabled = options.query.enabled
    return conflictsQuery.current
  },
  // Applies the hook's `select`, as the query would.
  useGetWorkloadForecast: (options: {
    query: { select: (forecast: WorkloadForecast) => unknown }
  }) => ({
    data: forecastData.current && options.query.select(forecastData.current),
  }),
}))
// The dialog for a new reservation.
vi.mock("@/api/generated/allocations/allocations", () => ({
  useCreateAllocation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateAllocation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock("@/api/generated/users/users", () => ({
  useListUsers: () => ({ data: [] }),
}))
const updateTasks = vi.hoisted(() => ({ mutateAsync: vi.fn() }))
vi.mock("@/api/generated/tasks/tasks", () => ({
  useUpdateTasks: () => updateTasks,
  getUpdateTasksMutationKey: () => ["updateTasks"],
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const anna = { id: "anna", name: "Anna", avatar_url: null }
const ben = { id: "ben", name: "Ben", avatar_url: null }
const KW42 = "2026-10-12"
const KW43 = "2026-10-19"
const KW44 = "2026-10-26"

function unit(overrides: Partial<WorkloadUnit>): WorkloadUnit {
  return {
    source: "task",
    project_id: "web",
    task_id: "w1",
    person_id: "anna",
    week: KW43,
    month: "2026-10-01",
    minutes: 0,
    reserved_minutes: null,
    flags: [],
    ...overrides,
  }
}

function capacity(personId: string): WorkloadCapacity[] {
  return [
    { person_id: personId, week: KW42, month: "2026-10-01", minutes: 1440 },
    { person_id: personId, week: KW43, month: "2026-10-01", minutes: 2400 },
    { person_id: personId, week: KW44, month: "2026-10-01", minutes: 2400 },
  ]
}

// Anna is over in KW 43 (41:00 of 40:00 h, partly a reservation of Website) and near
// her limit in KW 44 (32:00 h); nobody has an Intranet task yet; Ben has undated work.
const workload: Workload = {
  date_from: KW42,
  date_to: "2026-12-06",
  today: "2026-10-14",
  people: [
    { user: anna, has_schedule: true, unestimated_count: 1 },
    { user: ben, has_schedule: true, unestimated_count: 0 },
  ],
  projects: [
    {
      id: "web",
      key: "WEB",
      name: "Website",
      color: "teal",
      is_template: false,
      customer: { id: "acme", name: "ACME" },
    },
    {
      id: "intra",
      key: "INT",
      name: "Intranet",
      color: "orange",
      is_template: false,
      customer: { id: "beta", name: "Beta" },
    },
  ],
  tasks: [
    { id: "w1", key: "WEB-1", title: "Startseite" },
    { id: "w2", key: "WEB-2", title: "Irgendwann" },
    { id: "i1", key: "INT-1", title: "Suche" },
    { id: "i2", key: "INT-2", title: "Rechte" },
  ],
  units: [
    unit({ minutes: 360 }),
    unit({
      source: "reservation",
      task_id: null,
      minutes: 600,
      reserved_minutes: 960,
    }),
    unit({ project_id: "intra", task_id: "i1", minutes: 1500 }),
    unit({ project_id: "intra", task_id: "i1", week: KW44, minutes: 1920 }),
    unit({
      project_id: "intra",
      task_id: "i2",
      person_id: null,
      minutes: 240,
      flags: ["unassigned"],
    }),
    unit({
      task_id: "w2",
      person_id: "ben",
      week: null,
      month: null,
      minutes: 300,
    }),
  ],
  capacity: [...capacity("anna"), ...capacity("ben")],
  unassigned_unestimated_count: 0,
  unestimated_tasks: [
    { id: "i3", key: "INT-3", title: "Export" },
    { id: "w3", key: "WEB-3", title: "Impressum" },
    { id: "w4", key: "WEB-4", title: "Kontakt" },
  ],
  conflicts: [],
  budgets: [],
}

const noConflicts: WorkloadConflicts = {
  date_from: KW42,
  date_to: "2026-12-06",
  today: "2026-10-14",
  conflicts: [],
  budgets: [],
  undated: [],
  tasks: [],
}

/** The page with `search` (from KW 42 unless it says otherwise); returns the handler
 *  that gets the changed search. */
function renderPage(search: PlanningSearch = {}) {
  const onSearchChange = vi.fn<(search: PlanningSearch) => void>()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlanningPage
        search={{ from: KW42, ...search }}
        onSearchChange={onSearchChange}
      />
    </QueryClientProvider>,
  )
  return onSearchChange
}

/** The page keeping its search, as the route does: tabs and links switch for real. */
function LivePage({
  initial,
  onSearchChange,
}: {
  initial: PlanningSearch
  onSearchChange: (search: PlanningSearch) => void
}) {
  const [current, setCurrent] = useState(initial)
  return (
    <PlanningPage
      search={current}
      onSearchChange={(next) => {
        onSearchChange(next)
        setCurrent(next)
      }}
    />
  )
}

function renderLivePage(search: PlanningSearch = {}) {
  const onSearchChange = vi.fn<(search: PlanningSearch) => void>()
  const client = new QueryClient()
  const tree = () => (
    <QueryClientProvider client={client}>
      <LivePage
        initial={{ from: KW42, ...search }}
        onSearchChange={onSearchChange}
      />
    </QueryClientProvider>
  )
  const view = render(tree())
  return { onSearchChange, rerender: () => view.rerender(tree()) }
}

function rowOf(text: string) {
  const row = screen.getAllByText(text)[0]?.closest("tr")
  if (!row) throw new Error(`no row for ${text}`)
  return within(row)
}

// Website's tasks would be done in KW 47; Intranet's not within the forecast.
const forecast: WorkloadForecast = {
  today: "2026-10-15",
  until: "2027-10-15",
  at_risk: [
    {
      task: { id: "w1", key: "WEB-1", title: "Startseite" },
      due_date: "2026-10-30",
      finishes_on: "2026-11-07",
    },
    {
      task: { id: "i1", key: "INT-1", title: "Suche" },
      due_date: "2026-10-30",
      finishes_on: null,
    },
  ],
  projects: [
    { project_id: "web", finishes_on: "2026-11-20" },
    { project_id: "intra", finishes_on: null },
  ],
}

function loaded(data: unknown) {
  return { isPending: false, isError: false, data, refetch: vi.fn() }
}

beforeEach(() => {
  query.current = loaded(workload)
  dayPlanQuery.current = loaded(dayPlan)
  conflictsQuery.current = loaded(noConflicts)
  forecastData.current = forecast
  vi.clearAllMocks()
})

// KW 42, today Wednesday: Anna has WEB-1 (overdue) today and its rest tomorrow, after
// an hour of appointments; Ben has no weekly hours.
const dayPlan: DayPlan = {
  today: "2026-10-14",
  date_from: KW42,
  date_to: "2026-10-18",
  people: [
    {
      user: anna,
      has_schedule: true,
      calendar: true,
      unplannable: [{ id: "i9", key: "INT-9", title: "Ohne Schätzung" }],
      days: [
        "2026-10-12",
        "2026-10-13",
        "2026-10-14",
        "2026-10-15",
        "2026-10-16",
        "2026-10-17",
        "2026-10-18",
      ].map((date, index) => ({
        date,
        capacity_minutes: index < 5 ? 480 : 0,
        appointment_minutes: date === "2026-10-15" ? 60 : 0,
        logged_minutes: date === "2026-10-12" ? 450 : 0,
        work:
          date === "2026-10-14"
            ? [dayWork({ minutes: 480, continues: true })]
            : date === "2026-10-15"
              ? [dayWork({ minutes: 120, continued: true })]
              : [],
      })),
    },
    {
      user: ben,
      has_schedule: false,
      calendar: false,
      unplannable: [],
      days: [],
    },
  ],
  tasks: [{ id: "w1", key: "WEB-1", title: "Startseite" }],
  projects: [
    {
      id: "web",
      key: "WEB",
      name: "Website",
      color: "teal",
      is_template: false,
      customer: { id: "acme", name: "ACME" },
    },
  ],
}

function dayWork(overrides: Partial<DayPlanWork>): DayPlanWork {
  return {
    task_id: "w1",
    project_id: "web",
    minutes: 0,
    due_date: "2026-10-13",
    continued: false,
    continues: false,
    flags: ["overdue"],
    ...overrides,
  }
}

describe("PlanningPage, days", () => {
  it("shows each person's days as cards, with appointments and what's free", () => {
    renderPage({ zoom: "days" })
    expect(screen.getByText("KW 42 · 12.10. – 18.10.")).toBeInTheDocument()
    // Monday to Friday: nobody works at the weekend.
    expect(screen.getByText("Mi 14.10.")).toBeInTheDocument()
    expect(screen.queryByText("Sa 17.10.")).toBeNull()

    const anna = rowOf("Anna")
    expect(anna.getByText("1 nicht planbar")).toBeInTheDocument()
    expect(anna.getByText("7:30 h erfasst")).toBeInTheDocument()
    const cards = anna.getAllByRole("link", { name: /Startseite/ })
    expect(cards.map((card) => card.textContent)).toEqual([
      "WEB-18:00 hStartseite",
      "↳ WEB-12:00 hStartseite",
    ])
    expect(cards[0]).toHaveAttribute("href", "/tasks/WEB-1")
    expect(anna.getByText("Termine 1:00 h")).toBeInTheDocument()
    expect(anna.getByText("8:00 h / 8:00 h")).toBeInTheDocument()
    expect(anna.getByText("2:00 h / 7:00 h")).toBeInTheDocument()

    expect(rowOf("Ben").getByText("ohne Wochenstunden")).toBeInTheDocument()
  })

  it("shows the days per project, with who works on them", () => {
    renderPage({ zoom: "days", axis: "projects" })
    const web = rowOf("Website")
    expect(web.getByText("ACME")).toBeInTheDocument()
    expect(
      web
        .getAllByRole("link", { name: /Startseite/ })
        .map((card) => card.textContent),
    ).toEqual(["WEB-18:00 hStartseiteAnna", "↳ WEB-12:00 hStartseiteAnna"])
  })

  it("marks a card after its task's due date", () => {
    const late: DayPlan = {
      ...dayPlan,
      people: [
        {
          ...(dayPlan.people[0] as DayPlan["people"][number]),
          days: [
            {
              date: "2026-10-16",
              capacity_minutes: 480,
              appointment_minutes: 0,
              logged_minutes: 0,
              work: [
                dayWork({ minutes: 60, due_date: "2026-10-15", flags: [] }),
              ],
            },
          ],
        },
      ],
    }
    dayPlanQuery.current = loaded(late)
    renderPage({ zoom: "days" })
    const card = rowOf("Anna").getByRole("link", { name: /Startseite/ })
    expect(card).toHaveClass("border-destructive")
  })

  it("hides the cards of other projects", () => {
    renderPage({ zoom: "days", project: "INT" })
    // INT isn't in the day plan's projects: everything shows.
    expect(rowOf("Anna").getAllByRole("link")).toHaveLength(2)
  })

  it("switches between days, weeks and months", () => {
    const toDays = renderPage({ from: "2026-10-14" })
    fireEvent.click(screen.getByRole("tab", { name: "Tage" }))
    expect(toDays).toHaveBeenLastCalledWith({
      zoom: "days",
      from: "2026-10-12",
    })
    cleanup()

    const toWeeks = renderPage({ zoom: "days" })
    fireEvent.click(screen.getByRole("tab", { name: "Wochen" }))
    expect(toWeeks).toHaveBeenLastCalledWith({ zoom: undefined, from: KW42 })
  })
})

describe("PlanningPage, people", () => {
  it("shows each person's load against their capacity, with its level", () => {
    renderPage()
    expect(screen.getByText(/^Datenstand:/)).toHaveTextContent(
      /^Datenstand: 3 offene Aufgaben ohne Schätzung · 1 ohne Fälligkeit/,
    )

    const row = rowOf("Anna")
    expect(row.getByText("1 ohne Schätzung")).toBeInTheDocument()
    const over = row.getByRole("button", {
      name: "Anna, KW 43: 41:00 / 40:00 h, Überplant",
    })
    expect(within(over).getByRole("img", { name: "Überplant" })).toBeTruthy()
    const near = row.getByRole("button", {
      name: "Anna, KW 44: 32:00 / 40:00 h, Ab 80 % ausgelastet",
    })
    expect(
      within(near).getByRole("img", { name: "Ab 80 % ausgelastet" }),
    ).toBeTruthy()
    // This week's capacity counts from today; nothing planned yet.
    expect(row.getByText("0:00 / 24:00 h")).toBeInTheDocument()

    // The reservation's uncovered part is hatched in the project's bar.
    const reserved = over.querySelector('[data-part="web|reservation"]')
    expect(reserved?.className).toContain("hatched")
    expect(reserved?.className).toContain("bg-project-teal")

    expect(rowOf("Nicht zugewiesen").getByText("4:00 h")).toBeInTheDocument()
    expect(rowOf("Ben").getByText("5:00 h")).toBeInTheDocument()
  })

  it("lists the tasks behind the Datenstand counts", () => {
    renderPage()
    fireEvent.click(
      screen.getByRole("button", { name: "3 offene Aufgaben ohne Schätzung" }),
    )
    const unestimated = within(screen.getByRole("dialog"))
    expect(
      unestimated.getByText("Offene Aufgaben ohne Schätzung"),
    ).toBeInTheDocument()
    expect(
      unestimated.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual(["/tasks/INT-3", "/tasks/WEB-3", "/tasks/WEB-4"])
    cleanup()

    renderPage()
    fireEvent.click(screen.getByRole("button", { name: "1 ohne Fälligkeit" }))
    const undated = within(screen.getByRole("dialog"))
    expect(
      undated.getByText("Offene Aufgaben ohne Fälligkeit"),
    ).toBeInTheDocument()
    expect(undated.getByRole("link", { name: /WEB-2/ })).toHaveAttribute(
      "href",
      "/tasks/WEB-2",
    )
    expect(undated.getByText("5:00 h")).toBeInTheDocument()
  })

  it("opens the tasks and reservations behind a number", () => {
    renderPage()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Anna, KW 43: 41:00 / 40:00 h, Überplant",
      }),
    )
    const popover = within(screen.getByRole("dialog"))
    expect(popover.getByText("Anna · KW 43")).toBeInTheDocument()
    expect(popover.getByText("INT-1")).toBeInTheDocument()
    expect(popover.getByText("Startseite")).toBeInTheDocument()
    expect(
      popover.getByText(
        "Reservierung: 16:00 h, davon 6:00 h durch Aufgaben belegt",
      ),
    ).toBeInTheDocument()
  })

  it("expands a person to their projects", () => {
    renderPage()
    fireEvent.click(
      screen.getByRole("button", { name: "Projekte von Anna einblenden" }),
    )
    expect(rowOf("Intranet").getByText("25:00 h")).toBeInTheDocument()
    expect(rowOf("Website").getByText("16:00 h")).toBeInTheDocument()
  })

  it("hides people without work in the filtered projects", () => {
    renderPage({ project: "INT" })
    expect(screen.queryByText("Ben")).toBeNull()
    expect(screen.getByText("Anna")).toBeInTheDocument()
    expect(screen.getByText("Nicht zugewiesen")).toBeInTheDocument()
  })

  it("shrinks the later weeks of a narrow table instead of dropping them", () => {
    renderPage({ axis: "projects" })
    const kw49 = screen.getByRole("columnheader", { name: /KW 49/ })
    // Taken out of the table, a column would leave the rows spanning all of them
    // (customer headings) an empty band.
    expect(kw49.className).toContain("plan:invisible")
    expect(kw49.className).toContain("plan:w-0")
    expect(kw49.className).not.toContain("plan:hidden")
  })

  it("says why weeks too far away don't load", () => {
    query.current = {
      isPending: false,
      isError: true,
      data: undefined,
      error: new ApiError(422, {
        detail: { code: "workload_date_out_of_range" },
      }),
      refetch: vi.fn(),
    }
    renderPage({ from: "2028-01-03" })
    expect(
      screen.getByText("Die Planung konnte nicht geladen werden."),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Die Planung reicht höchstens ein Jahr vor oder zurück.",
      ),
    ).toBeInTheDocument()
  })

  it("shows everything for filters the plan doesn't know", () => {
    // The last open task of a project closed, or a pasted link.
    renderPage({ project: "GONE" })
    expect(screen.getByText("Ben")).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Projekte filtern" }),
    ).toHaveTextContent("Alle Projekte")
    cleanup()

    // Someone deactivated.
    renderPage({ person: "gone" })
    expect(screen.getByText("Anna")).toBeInTheDocument()
    expect(screen.getByText("Ben")).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Person filtern" }),
    ).toHaveTextContent("Alle Personen")
  })

  it("names the filtered projects it knows", () => {
    renderPage({ project: "INT,GONE" })
    expect(
      screen.getByRole("combobox", { name: "Projekte filtern" }),
    ).toHaveTextContent("Intranet")
  })

  it("sums the weeks per month", () => {
    renderPage({ zoom: "months" })
    expect(
      rowOf("Anna").getByRole("button", {
        name: "Anna, Oktober 2026: 73:00 / 104:00 h",
      }),
    ).toBeInTheDocument()
  })
})

describe("PlanningPage, header", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 9, 15, 12))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("keeps the first week or month in view when the zoom changes", () => {
    const toMonths = renderPage({ from: "2026-11-04" })
    fireEvent.click(screen.getByRole("tab", { name: "Monate" }))
    expect(toMonths).toHaveBeenLastCalledWith({
      zoom: "months",
      from: "2026-11-01",
    })
    cleanup()

    // Back to weeks: the week the month starts in.
    const toWeeks = renderPage({ zoom: "months", from: "2026-11-01" })
    fireEvent.click(screen.getByRole("tab", { name: "Wochen" }))
    expect(toWeeks).toHaveBeenLastCalledWith({
      zoom: undefined,
      from: "2026-10-26",
    })
    cleanup()

    // Today's stays today's.
    const today = renderPage({ from: undefined })
    fireEvent.click(screen.getByRole("tab", { name: "Monate" }))
    expect(today).toHaveBeenLastCalledWith({ zoom: "months", from: undefined })
  })

  it("moves by a week, or by a month in the months zoom", () => {
    const weeks = renderPage()
    expect(screen.getByText("KW 42 – KW 49")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Nächste Woche" }))
    expect(weeks).toHaveBeenLastCalledWith({ from: KW43 })
    cleanup()

    const months = renderPage({ zoom: "months", from: "2026-10-01" })
    expect(screen.getByText("Oktober 2026 – Februar 2027")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Nächster Monat" }))
    expect(months).toHaveBeenLastCalledWith({
      zoom: "months",
      from: "2026-11-01",
    })
    fireEvent.click(screen.getByRole("button", { name: "Vorheriger Monat" }))
    expect(months).toHaveBeenLastCalledWith({
      zoom: "months",
      from: "2026-09-01",
    })
  })

  it("leads back to this week or month only from elsewhere", () => {
    renderPage({ from: "2026-10-14" })
    expect(screen.queryByRole("button", { name: "Diese Woche" })).toBeNull()
    cleanup()

    const later = renderPage({ from: "2026-11-02" })
    fireEvent.click(screen.getByRole("button", { name: "Diese Woche" }))
    expect(later).toHaveBeenLastCalledWith({ from: undefined })
    cleanup()

    renderPage({ zoom: "months", from: "2026-10-01" })
    expect(screen.queryByRole("button", { name: "Dieser Monat" })).toBeNull()
    cleanup()

    renderPage({ zoom: "months", from: "2026-12-01" })
    expect(
      screen.getByRole("button", { name: "Dieser Monat" }),
    ).toBeInTheDocument()
  })

  it("writes the filters into the URL", async () => {
    const onSearchChange = renderPage({ project: "WEB" })
    fireEvent.click(screen.getByRole("combobox", { name: "Projekte filtern" }))
    fireEvent.click(await screen.findByRole("option", { name: "Intranet" }))
    expect(onSearchChange).toHaveBeenLastCalledWith({
      from: KW42,
      project: "WEB,INT",
    })
    // The last one taken out: all projects.
    fireEvent.click(screen.getByRole("option", { name: "Website" }))
    expect(onSearchChange).toHaveBeenLastCalledWith({
      from: KW42,
      project: undefined,
    })
    cleanup()

    const person = renderPage()
    fireEvent.click(screen.getByRole("combobox", { name: "Person filtern" }))
    const ben = await screen.findByRole("option", { name: "Ben" })
    // The select takes a click only after a press on the item.
    fireEvent.pointerDown(ben, { pointerType: "mouse" })
    fireEvent.click(ben)
    expect(person).toHaveBeenLastCalledWith({ from: KW42, person: "ben" })
  })
})

describe("PlanningPage, projects", () => {
  it("shows each project's demand, its collisions and the team's bottom line", () => {
    renderPage({ axis: "projects" })
    expect(screen.getByText("ACME")).toBeInTheDocument()

    const website = rowOf("Website")
    const collision = website.getByRole("button", {
      name: "Website, KW 43: 16:00 h. Kollidiert mit Intranet bei Anna (41:00 / 40:00 h)",
    })
    expect(
      within(collision).getByRole("img", { name: "Überplant" }),
    ).toBeTruthy()
    expect(website.getByText("5:00 h")).toBeInTheDocument() // undated

    // 6:00 + 10:00 reserved + 25:00 + 4:00 nobody's, of 2 × 40:00 h.
    expect(rowOf("Bedarf gesamt").getAllByText("45:00 h")).toHaveLength(1)
    expect(rowOf("Kapazität Team").getAllByText("80:00 h")).toHaveLength(2)
    expect(rowOf("Frei").getByText("35:00 h")).toBeInTheDocument()
  })

  it("lists the person on every line of a cell", () => {
    renderPage({ axis: "projects" })
    fireEvent.click(
      rowOf("Intranet").getByRole("button", {
        name: /^Intranet, KW 43: 29:00 h/,
      }),
    )
    const popover = within(screen.getByRole("dialog"))
    expect(popover.getByText("Anna")).toBeInTheDocument()
    expect(popover.getByText("Nicht zugewiesen")).toBeInTheDocument()
    expect(popover.getByText("ohne Zuweisung")).toBeInTheDocument()
  })
})

describe("PlanningPage, reservations", () => {
  // Relaunch has no tasks yet, only reservations in KW 43: 16:00 h for Ben and
  // 8:00 h for someone.
  beforeEach(() => {
    query.current = {
      isPending: false,
      isError: false,
      refetch: vi.fn(),
      data: {
        ...workload,
        projects: [
          ...workload.projects,
          {
            id: "rel",
            key: "REL",
            name: "Relaunch",
            color: "violet",
            is_template: false,
            customer: { id: "beta", name: "Beta" },
          },
        ],
        units: [
          ...workload.units,
          unit({
            source: "reservation",
            project_id: "rel",
            task_id: null,
            person_id: "ben",
            minutes: 960,
            reserved_minutes: 960,
          }),
          unit({
            source: "reservation",
            project_id: "rel",
            task_id: null,
            person_id: null,
            minutes: 480,
            reserved_minutes: 480,
          }),
        ],
      } satisfies Workload,
    }
  })

  it("lists a project with only reservations, its people and the demand", () => {
    renderPage({ axis: "projects" })
    expect(
      rowOf("Relaunch").getByRole("button", {
        name: "Relaunch, KW 43: 24:00 h",
      }),
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: "Personen in Relaunch einblenden" }),
    )
    expect(rowOf("Ben").getByText("16:00 h")).toBeInTheDocument()
    expect(rowOf("Nicht zugewiesen").getByText("8:00 h")).toBeInTheDocument()

    // 45:00 h of tasks and Website's reservation, and 24:00 h reserved for Relaunch.
    expect(rowOf("Bedarf gesamt").getByText("69:00 h")).toBeInTheDocument()
    expect(rowOf("Frei").getByText("11:00 h")).toBeInTheDocument()
  })

  it("links a reservation to the project's reservations", () => {
    renderPage({ axis: "projects" })
    fireEvent.click(
      rowOf("Relaunch").getByRole("button", {
        name: "Relaunch, KW 43: 24:00 h",
      }),
    )
    const popover = within(screen.getByRole("dialog"))
    expect(popover.getByText(/Reservierung: 16:00 h/)).toBeInTheDocument()
    expect(popover.getByText(/Reservierung: 8:00 h/)).toBeInTheDocument()
    for (const link of popover.getAllByRole("link", { name: "Relaunch" })) {
      expect(link).toHaveAttribute("href", "/projects/REL#reservations")
    }
  })

  it("adds a reservation from the project's row menu", async () => {
    renderPage({ axis: "projects" })
    fireEvent.click(
      screen.getByRole("button", { name: "Aktionen für Relaunch" }),
    )
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Reservierung anlegen" }),
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Reservierung anlegen",
    })
    expect(within(dialog).getByText("Relaunch")).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Stunden pro Woche")).toHaveValue("")
  })
})

describe("PlanningPage, forecast", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 9, 15, 12))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("counts the tasks at risk on the Datenstand line and lists them", () => {
    renderPage()
    fireEvent.click(
      screen.getByRole("button", { name: "2 voraussichtlich zu spät" }),
    )
    const popover = within(screen.getByRole("dialog"))
    expect(
      popover.getByText("Voraussichtlich nicht bis zur Fälligkeit fertig"),
    ).toBeInTheDocument()
    expect(popover.getByRole("link", { name: /WEB-1/ })).toHaveAttribute(
      "href",
      "/tasks/WEB-1",
    )
    expect(
      popover.getByText("fällig 30.10., fertig ca. 07.11."),
    ).toBeInTheDocument()
    expect(
      popover.getByText("fällig 30.10., fertig erst nach dem 15.10.2027"),
    ).toBeInTheDocument()
  })

  it("says so when nothing is at risk", () => {
    forecastData.current = { ...forecast, at_risk: [] }
    renderPage()
    expect(screen.getByText("· 0 voraussichtlich zu spät")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /voraussichtlich zu spät/ }),
    ).toBeNull()
  })

  it("shows when each project would be done, after the weeks", () => {
    renderPage({ axis: "projects" })
    const headers = screen
      .getAllByRole("columnheader")
      .map((header) => header.textContent)
    expect(headers.slice(-2)).toEqual(["Ohne Fälligkeit", "Fertig ca."])
    expect(rowOf("Website").getByText("KW 47")).toBeInTheDocument()
    expect(rowOf("Intranet").getByText("nach KW 41/2027")).toBeInTheDocument()
  })

  it("leaves the finish dates out of the people view", () => {
    renderPage()
    expect(screen.queryByText("Fertig ca.")).toBeNull()
  })
})

// Anna's KW 43 (red above) with two ways out, and a budget the plan goes over.
const postpone: WorkloadSuggestion = {
  move: "postpone",
  task_id: "i1",
  project_id: "intra",
  start_date: null,
  due_date: "2026-10-23",
  new_start_date: null,
  new_due_date: "2026-10-30",
  added_person_id: null,
  removed_person_id: null,
  result: "resolves",
  cells: [
    { person_id: "anna", week: KW43, minutes: 2400, capacity_minutes: 2400 },
    { person_id: "anna", week: KW44, minutes: 2000, capacity_minutes: 2400 },
  ],
  budget_months: [],
  patch: { task_ids: ["i1"], due_date: "2026-10-30" },
}
const handOver: WorkloadSuggestion = {
  ...postpone,
  move: "hand_over",
  new_due_date: "2026-10-23",
  added_person_id: "ben",
  removed_person_id: "anna",
  cells: [
    { person_id: "anna", week: KW43, minutes: 960, capacity_minutes: 2400 },
    { person_id: "ben", week: KW43, minutes: 1500, capacity_minutes: 2400 },
  ],
  budget_months: ["2026-10-01"],
  patch: {
    task_ids: ["i1"],
    add_assignee_ids: ["ben"],
    remove_assignee_ids: ["anna"],
  },
}
const conflicts: WorkloadConflicts = {
  ...noConflicts,
  conflicts: [
    {
      person_id: "anna",
      week: KW43,
      minutes: 2460,
      capacity_minutes: 2400,
      overflow_minutes: 60,
      items: [
        {
          source: "task",
          project_id: "intra",
          task_id: "i1",
          minutes: 1500,
          flags: [],
          movable: true,
        },
        {
          source: "reservation",
          project_id: "web",
          task_id: null,
          minutes: 600,
          flags: [],
          movable: false,
        },
      ],
      suggestions: [handOver, postpone],
    },
  ],
  budgets: [
    {
      project_id: "web",
      period: "total",
      month: null,
      planned_minutes: 3000,
      left_minutes: 2400,
    },
  ],
  tasks: workload.tasks,
}

const CONFLICT = "KW 43 · Anna · 41:00 / 40:00 h (+1:00 h)"

function openPanel() {
  fireEvent.click(screen.getByRole("tab", { name: "2 Konflikte" }))
  fireEvent.click(screen.getByRole("button", { name: CONFLICT }))
}

function suggestionRow(text: string): HTMLElement {
  const row = screen.getByText(text).closest("li")
  if (!row) throw new Error(`no suggestion ${text}`)
  return row
}

describe("PlanningPage, conflicts", () => {
  beforeEach(() => {
    // The plan has the conflicts without suggestions; the panel's query has them.
    query.current = loaded({
      ...workload,
      conflicts: conflicts.conflicts.map((conflict) => ({
        ...conflict,
        suggestions: [],
      })),
      budgets: conflicts.budgets,
    } satisfies Workload)
    conflictsQuery.current = loaded(conflicts)
  })

  it("counts the plan's conflicts and loads the suggestions on their tab", () => {
    renderLivePage()
    expect(conflictsQuery.enabled).toBe(false)
    fireEvent.click(screen.getByRole("tab", { name: "2 Konflikte" }))
    expect(conflictsQuery.enabled).toBe(true)
    // Instead of the people.
    expect(screen.queryByText("Ben")).toBeNull()
  })

  it("opens the tab from a link, which then leaves the URL", () => {
    const { onSearchChange } = renderLivePage({ conflicts: true })
    expect(conflictsQuery.enabled).toBe(true)
    expect(screen.getByRole("button", { name: CONFLICT })).toBeInTheDocument()
    expect(onSearchChange).toHaveBeenLastCalledWith({
      from: KW42,
      axis: "conflicts",
      conflicts: undefined,
    })
  })

  it("lists the conflicts with their work and suggestions", () => {
    renderLivePage()
    openPanel()
    expect(screen.getAllByText("INT-1").length).toBeGreaterThan(0)
    expect(screen.getByText("Reservierung Website")).toBeInTheDocument()

    expect(screen.getByText("INT-1 an Ben statt Anna")).toBeInTheDocument()
    expect(
      screen.getByText("KW 43: 16:00 / 40:00 h · Ben KW 43: 25:00 / 40:00 h"),
    ).toBeInTheDocument()
    expect(
      screen.getByText("Im Oktober 2026 damit über dem Budget"),
    ).toBeInTheDocument()
    expect(
      screen.getByText("INT-1 fällig am 30.10. statt 23.10."),
    ).toBeInTheDocument()
    expect(
      screen.getByText("KW 43: 40:00 / 40:00 h, KW 44: 33:20 / 40:00 h"),
    ).toBeInTheDocument()

    expect(
      screen.getByText(
        "Website · Budget: geplant 50:00 h, übrig 40:00 h (+10:00 h)",
      ),
    ).toBeInTheDocument()
    expect(screen.getByText("Schätzungen prüfen")).toBeInTheDocument()
  })

  it("says what a suggestion does when it doesn't clear the conflict", () => {
    const assign: WorkloadSuggestion = {
      ...handOver,
      move: "assign",
      removed_person_id: null,
      result: "distributes",
      budget_months: [],
      patch: { task_ids: ["i1"], add_assignee_ids: ["ben"] },
    }
    conflictsQuery.current = loaded({
      ...conflicts,
      conflicts: conflicts.conflicts.map((conflict) => ({
        ...conflict,
        suggestions: [{ ...postpone, result: "reduces" }, assign],
      })),
    } satisfies WorkloadConflicts)
    renderLivePage()
    openPanel()
    expect(
      within(suggestionRow("INT-1 fällig am 30.10. statt 23.10.")).getByText(
        "Macht den Konflikt kleiner",
      ),
    ).toBeInTheDocument()
    const assigned = within(suggestionRow("INT-1 an Ben"))
    expect(
      assigned.getByText("Verteilt die Arbeit; der Engpass bleibt"),
    ).toBeInTheDocument()
    expect(assigned.queryByText("Macht den Konflikt kleiner")).toBeNull()
  })

  it("applies a suggestion through the bulk edit", async () => {
    renderLivePage()
    openPanel()
    const suggestion = suggestionRow("INT-1 fällig am 30.10. statt 23.10.")
    fireEvent.click(
      within(suggestion).getByRole("button", { name: "Anwenden" }),
    )

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "INT-1 verschoben",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Öffnen" }),
        }),
      ),
    )
    expect(updateTasks.mutateAsync).toHaveBeenCalledWith({
      data: { task_ids: ["i1"], due_date: "2026-10-30" },
    })
  })

  it("scrolls to the conflict behind a red cell once the panel has loaded", () => {
    const scroll = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => {})
    conflictsQuery.current = { ...loaded(undefined), isPending: true }
    const { rerender } = renderLivePage()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Anna, KW 43: 41:00 / 40:00 h, Überplant",
      }),
    )
    expect(scroll).not.toHaveBeenCalled()

    conflictsQuery.current = loaded(conflicts)
    rerender()
    expect(scroll).toHaveBeenCalledOnce()
    expect(scroll.mock.contexts[0]).toHaveAttribute(
      "id",
      `conflict-anna|${KW43}`,
    )
    scroll.mockRestore()
  })

  it("opens the conflict behind a red cell", () => {
    renderLivePage()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Anna, KW 43: 41:00 / 40:00 h, Überplant",
      }),
    )
    expect(screen.getByRole("button", { name: CONFLICT })).toHaveAttribute(
      "aria-expanded",
      "true",
    )
    expect(screen.getByText("INT-1 an Ben statt Anna")).toBeInTheDocument()
  })
})
