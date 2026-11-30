import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  type AbsenceRead,
  type ProjectRead,
  type TaskRead,
  TaskStatus,
  type UserRef,
} from "@/api/generated/model"

import { TaskGantt } from "./TaskGantt"

const queries = vi.hoisted(() => ({
  tasks: undefined as unknown,
  matching: undefined as unknown,
  absences: undefined as unknown,
  absenceParams: [] as unknown[],
}))

vi.mock("@/api/generated/tasks/tasks", () => ({
  // The filtered list (only with filters) says which tasks match.
  useListTasks: (params: { assignee_id?: string[] }) =>
    params.assignee_id ? queries.matching : queries.tasks,
}))
vi.mock("@/api/generated/capacity/capacity", () => ({
  useListAbsences: (params: unknown) => {
    queries.absenceParams.push(params)
    return queries.absences
  },
  getListHolidaysQueryOptions: (params: unknown) => ({
    queryKey: ["/api/holidays", params],
    queryFn: () => Promise.resolve([]),
  }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }))
const mutations = vi.hoisted(() => ({ updateTask: vi.fn() }))
vi.mock("./useTaskMutations", () => ({ useTaskMutations: () => mutations }))
const navigate = vi.hoisted(() => vi.fn())
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: React.ComponentProps<"a">) => (
    <a href="/tasks" className={className}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
}))

const project = { id: "p1", key: "WR", archived_at: null } as ProjectRead

let position = 0
function task(
  id: string,
  title: string,
  fields: Partial<TaskRead> = {},
): TaskRead {
  position += 1
  return {
    id,
    key: `WR-${position}`,
    title,
    status: TaskStatus.not_started,
    parent: null,
    start_date: null,
    due_date: null,
    position,
    assignees: [],
    blocked_by: [],
    estimate_minutes: null,
    logged_minutes: 0,
    repeat: null,
    ...fields,
  } as TaskRead
}

const link = ({ id, key, title, status }: TaskRead) => ({
  id,
  key,
  title,
  status,
})

const concept = task("a", "Konzept", {
  status: TaskStatus.in_progress,
  start_date: "2026-10-19",
  due_date: "2026-10-23",
})
const build = task("b", "Umsetzung", {
  start_date: "2026-10-26",
  due_date: "2026-11-06",
  blocked_by: [link(concept)],
})
const launch = task("c", "Launch", {
  due_date: "2026-11-10",
  blocked_by: [link(build)],
})
const design = task("p", "Design")
const drafts = task("s1", "Entwürfe", {
  parent: { id: design.id, key: design.key, title: design.title },
  start_date: "2026-10-20",
  due_date: "2026-10-22",
})
const review = task("s2", "Abstimmung", {
  parent: { id: design.id, key: design.key, title: design.title },
  start_date: "2026-10-27",
})
const legacy = task("x", "Altlast", {
  status: TaskStatus.closed,
  start_date: "2026-10-01",
  due_date: "2026-10-05",
})
const docs = task("d", "Doku", {
  start_date: "2026-11-02",
  due_date: "2026-11-04",
  blocked_by: [link(legacy)],
})
const all = [concept, build, launch, design, drafts, review, legacy, docs]

function loaded(data: TaskRead[]) {
  return { data, isPending: false, isError: false, refetch: vi.fn() }
}

function renderGantt(params = {}, shownProject = project) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TaskGantt
        project={shownProject}
        params={params}
        zoom="week"
        onZoomChange={vi.fn()}
      />
    </QueryClientProvider>,
  )
}

/** A task's bar (the arrows' names start with a key too). */
function bar(key: string): HTMLElement {
  const found = screen
    .getAllByRole("button", { name: new RegExp(`^${key} `) })
    .find((element) => element.dataset.shape)
  if (!found) throw new Error(`no bar for ${key}`)
  return found
}

describe("TaskGantt", () => {
  beforeEach(() => {
    queries.tasks = loaded(all)
    queries.matching = loaded([])
    queries.absences = { data: [] }
    queries.absenceParams = []
    mutations.updateTask.mockReset().mockResolvedValue(undefined)
    vi.mocked(toast.success).mockReset()
    navigate.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("draws each task's shape and the links between them", () => {
    const { container } = renderGantt()

    for (const title of ["Konzept", "Umsetzung", "Launch", "Entwürfe"]) {
      expect(screen.getByText(title)).toBeVisible()
    }
    expect(bar(concept.key).dataset.shape).toBe("bar")
    expect(bar(concept.key).getAttribute("aria-label")).toBe(
      `${concept.key} Konzept, 19.10.2026 – 23.10.2026`,
    )
    expect(bar(launch.key).dataset.shape).toBe("milestone")
    expect(bar(design.key).dataset.shape).toBe("summary")
    expect(bar(review.key).dataset.shape).toBe("startMarker")

    const edges = [...container.querySelectorAll("[data-edge]")].map((edge) =>
      edge.getAttribute("data-edge"),
    )
    expect(edges).toEqual(["a-b", "b-c"])
    // The closed blocker is hidden: its link is a stub labelled with its key.
    const stub = container.querySelector(`[data-stub="${legacy.key}"]`)
    expect(stub?.textContent).toContain(legacy.key)
  })

  it("folds a parent's subtasks away", () => {
    renderGantt()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Unteraufgaben von „Design“ ausblenden",
      }),
    )

    expect(screen.queryByText("Entwürfe")).toBeNull()
    expect(screen.queryByText("Abstimmung")).toBeNull()
    expect(
      screen.getByRole("button", {
        name: "Unteraufgaben von „Design“ einblenden",
      }),
    ).toHaveAttribute("aria-expanded", "false")
  })

  it("hides closed tasks until asked for", () => {
    const { container } = renderGantt()
    expect(screen.queryByText("Altlast")).toBeNull()

    const toggle = screen.getByRole("button", { name: "Geschlossene zeigen" })
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText("Altlast")).toBeVisible()
    expect(container.querySelector("[data-stub]")).toBeNull()
    expect(container.querySelector('[data-edge="x-d"]')).not.toBeNull()
  })

  it("shows the matching tasks while filtering, with their parents greyed", () => {
    queries.matching = loaded([drafts])
    renderGantt({ assignee_id: ["anna"] })

    expect(screen.getByText("Entwürfe")).toBeVisible()
    expect(screen.getByText("Design")).toBeVisible()
    expect(screen.queryByText("Konzept")).toBeNull()
  })

  it("asks to drag when no task has dates yet", () => {
    queries.tasks = loaded([task("n", "Ohne Termin")])
    renderGantt()

    expect(
      screen.getByText(
        "Zieh über eine Zeile, um Start- und Fälligkeitsdatum zu setzen",
      ),
    ).toBeVisible()
  })

  describe("rows and bars", () => {
    const late = task("o", "Kontaktformular", {
      status: TaskStatus.in_progress,
      start_date: "2026-10-14",
      due_date: "2026-10-18",
      estimate_minutes: 600,
      logged_minutes: 150,
    })
    const blocked = task("bl", "Analytics", {
      start_date: "2026-10-21",
      due_date: "2026-10-23",
      blocked_by: [link(late)],
    })
    const paused = task("w", "Cookie-Banner", {
      status: TaskStatus.paused,
      start_date: "2026-10-26",
      due_date: "2026-10-30",
    })
    const audit = task("pa", "SEO-Audit", {
      start_date: "2026-10-21",
      due_date: "2026-10-29",
      subtask_count: 3,
      subtask_done_count: 1,
    })
    const solid = task("so", "Ohne Schätzung", {
      status: TaskStatus.in_progress,
      start_date: "2026-10-19",
      due_date: "2026-10-22",
      logged_minutes: 90,
    })
    const golive = task("m", "Livegang", { due_date: "2026-11-12" })

    beforeEach(() => {
      // Tuesday, 20.10.: Kontaktformular was due on Sunday.
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 20, 12) })
      queries.tasks = loaded([late, blocked, paused, audit, solid, golive])
    })

    const rowOf = (title: string) => {
      const row = screen.getByText(title).closest<HTMLElement>("[data-row]")
      if (!row) throw new Error(`no row for ${title}`)
      return row
    }
    const notesOf = (title: string) =>
      rowOf(title).querySelector("[data-notes]")?.textContent

    it("shows the dates and short notes under each title", () => {
      renderGantt()

      expect(notesOf("Kontaktformular")).toBe("14.10.–18.10. · 2 Tage drüber")
      expect(notesOf("Analytics")).toBe("21.10.–23.10. · blockiert")
      expect(notesOf("Cookie-Banner")).toBe("26.10.–30.10. · Pausiert")
      expect(notesOf("SEO-Audit")).toBe("21.10.–29.10. · 1/3")
      expect(notesOf("Livegang")).toBe("Meilenstein · 12.11.")
      // Overdue and blocked stand out; the key isn't in the row, only in the bar's label.
      expect(screen.getByText("2 Tage drüber")).toHaveClass("text-destructive")
      expect(screen.getByText("blockiert")).toHaveClass("text-destructive")
      expect(rowOf("Analytics").textContent).not.toContain(blocked.key)
    })

    it("fills in-progress bars by logged over estimated time, parents by finished subtasks", () => {
      renderGantt()
      const fill = (key: string) =>
        bar(key).querySelector<HTMLElement>("[data-progress]")?.style.width

      expect(fill(late.key)).toBe("25%")
      // No estimate: solid.
      expect(fill(solid.key)).toBe("100%")
      expect(Number.parseFloat(fill(audit.key) ?? "")).toBeCloseTo(100 / 3)
      // Not started: outlined, no fill.
      expect(fill(blocked.key)).toBeUndefined()
    })

    it("draws the days past the due date up to today after an overdue bar", () => {
      renderGantt()

      const pieces =
        rowOf("Kontaktformular").querySelectorAll<HTMLElement>("[data-overdue]")
      expect(pieces).toHaveLength(1)
      // The range starts on Monday, 28.09. (two weeks before 14.10.); the piece runs from
      // 19.10. through today, 20.10., after a 2 px gap.
      expect(pieces[0]?.style.left).toBe(`${21 * 18 + 2}px`)
      expect(pieces[0]?.style.width).toBe(`${2 * 18 - 2}px`)
      expect(rowOf("Analytics").querySelector("[data-overdue]")).toBeNull()
    })

    describe("out of view", () => {
      // A 300 px label column and seven days of track (week zoom: 18 px a day).
      const LABELS = 300
      beforeEach(() => {
        Object.defineProperty(HTMLElement.prototype, "clientWidth", {
          configurable: true,
          get: () => LABELS + 7 * 18,
        })
        Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
          configurable: true,
          get: () => LABELS,
        })
      })
      afterEach(() => {
        Reflect.deleteProperty(HTMLElement.prototype, "clientWidth")
        Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth")
      })

      it("points to the shapes out of view and scrolls to one on a click", async () => {
        const research = task("r", "Recherche", {
          status: TaskStatus.done,
          start_date: "2026-10-05",
          due_date: "2026-10-09",
        })
        queries.tasks = loaded([research, solid, golive])
        const { container } = renderGantt()
        // The range starts on Monday, 21.09.; 19.10. to 25.10. are in view.
        const chart = container.querySelector<HTMLElement>(".overflow-auto")
        if (!chart) throw new Error("no chart")
        chart.scrollTo = vi.fn()
        chart.scrollLeft = 28 * 18
        fireEvent.scroll(chart)

        await vi.waitFor(() =>
          expect(container.querySelectorAll("[data-offscreen]")).toHaveLength(
            2,
          ),
        )
        const before = container.querySelector<HTMLElement>(
          '[data-offscreen="before"]',
        )
        expect(before?.textContent).toBe("09.10.")
        if (!before) throw new Error("no marker")
        fireEvent.focus(before)
        expect(
          await screen.findByText("Zum 09.10.2026 scrollen"),
        ).toBeInTheDocument()
        expect(
          container.querySelector('[data-offscreen="after"]')?.textContent,
        ).toBe("12.11.")

        // Recherche's start goes to the left third of the track.
        fireEvent.click(before as HTMLElement)
        expect(chart.scrollTo).toHaveBeenCalledWith({
          left: 14 * 18 + 9 - (7 * 18) / 3,
          behavior: "smooth",
        })
      })

      it("opens a task whose dates lie beyond the timeline", async () => {
        const typo = task("y", "Tippfehler", { due_date: "2206-03-01" })
        queries.tasks = loaded([typo, solid, golive])
        const { container } = renderGantt()
        const chart = container.querySelector<HTMLElement>(".overflow-auto")
        if (!chart) throw new Error("no chart")
        fireEvent.scroll(chart)

        const marker = await vi.waitFor(() => {
          const found = [
            ...container.querySelectorAll<HTMLElement>(
              '[data-offscreen="after"]',
            ),
          ].find((element) => element.textContent === "01.03.2206")
          if (!found) throw new Error("no marker")
          return found
        })
        fireEvent.focus(marker)
        expect(
          await screen.findByText(
            "01.03.2206 liegt außerhalb der Zeitachse: Aufgabe öffnen",
          ),
        ).toBeInTheDocument()
        fireEvent.click(marker)
        expect(navigate).toHaveBeenCalledWith({
          to: "/tasks/$taskKey",
          params: { taskKey: typo.key },
        })
      })
    })

    it("explains the shapes in a legend", () => {
      renderGantt()
      const legend = screen.getByRole("list", { name: "Legende" })

      for (const label of [
        "In Arbeit, mit Fortschritt",
        "Nicht begonnen",
        "Erledigt",
        "Überfällig",
        "Meilenstein",
        "Heute",
      ]) {
        expect(within(legend).getByText(label)).toBeVisible()
      }
    })
  })

  describe("editing dates", () => {
    // Week zoom: a day is 18 px wide.
    const DAY = 18
    const press = (element: HTMLElement, key: string, init = {}) =>
      fireEvent.keyDown(element, { key, ...init })

    it("moves a bar by a day per arrow key and saves the keys in a row as one change", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      renderGantt()

      press(bar(concept.key), "ArrowRight")
      press(bar(concept.key), "ArrowRight")
      // Shown at once, announced, saved after a pause.
      expect(bar(concept.key).getAttribute("aria-label")).toContain(
        "21.10.2026 – 25.10.2026",
      )
      expect(
        screen.getByText(`${concept.key}: 21.10.2026 – 25.10.2026`),
      ).toBeInTheDocument()
      expect(mutations.updateTask).not.toHaveBeenCalled()

      await act(() => vi.advanceTimersByTimeAsync(1000))

      expect(mutations.updateTask).toHaveBeenCalledExactlyOnceWith(concept.id, {
        start_date: "2026-10-21",
        due_date: "2026-10-25",
      })
    })

    it("changes only the due date with Shift and only the start date with Alt", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      renderGantt()

      press(bar(build.key), "ArrowRight", { shiftKey: true })
      press(bar(docs.key), "ArrowLeft", { altKey: true })
      await act(() => vi.advanceTimersByTimeAsync(1000))

      expect(mutations.updateTask).toHaveBeenCalledWith(build.id, {
        due_date: "2026-11-07",
      })
      expect(mutations.updateTask).toHaveBeenCalledWith(docs.id, {
        start_date: "2026-11-01",
      })
    })

    it("moves a bar dragged by its middle, and the drag doesn't open the task", async () => {
      renderGantt()
      const element = bar(concept.key)

      fireEvent.pointerDown(element, { button: 0, pointerId: 1, clientX: 100 })
      fireEvent.pointerMove(element, {
        pointerId: 1,
        clientX: 100 + 2 * DAY + 3,
      })
      // The dates show beside the bar while dragging.
      expect(screen.getByText("21.10.2026 – 25.10.2026")).toBeVisible()
      fireEvent.pointerUp(element, { pointerId: 1, clientX: 100 + 2 * DAY + 3 })
      fireEvent.click(element)

      await vi.waitFor(() =>
        expect(mutations.updateTask).toHaveBeenCalledWith(concept.id, {
          start_date: "2026-10-21",
          due_date: "2026-10-25",
        }),
      )
      expect(navigate).not.toHaveBeenCalled()
    })

    it("doesn't drag on a touch screen: the swipe scrolls, a tap opens the task", () => {
      renderGantt()
      const element = bar(concept.key)

      fireEvent.pointerDown(element, {
        button: 0,
        pointerId: 1,
        pointerType: "touch",
        clientX: 100,
      })
      fireEvent.pointerMove(element, {
        pointerId: 1,
        pointerType: "touch",
        clientX: 100 + 2 * DAY,
      })
      fireEvent.pointerUp(element, {
        pointerId: 1,
        pointerType: "touch",
        clientX: 100 + 2 * DAY,
      })
      fireEvent.click(element)

      expect(mutations.updateTask).not.toHaveBeenCalled()
      expect(navigate).toHaveBeenCalledWith({
        to: "/tasks/$taskKey",
        params: { taskKey: concept.key },
      })
    })

    it("changes one date when an end is dragged, and opens the task on a click", async () => {
      renderGantt()
      const due = bar(build.key).querySelector<HTMLElement>('[data-grip="due"]')
      if (!due) throw new Error("no handle")

      fireEvent.pointerDown(due, { button: 0, pointerId: 1, clientX: 300 })
      fireEvent.pointerMove(due, { pointerId: 1, clientX: 300 + 3 * DAY })
      fireEvent.pointerUp(due, { pointerId: 1, clientX: 300 + 3 * DAY })

      await vi.waitFor(() =>
        expect(mutations.updateTask).toHaveBeenCalledWith(build.id, {
          due_date: "2026-11-09",
        }),
      )

      // A press without moving is a click.
      fireEvent.pointerDown(bar(concept.key), {
        button: 0,
        pointerId: 2,
        clientX: 50,
      })
      fireEvent.pointerUp(bar(concept.key), { pointerId: 2, clientX: 51 })
      fireEvent.click(bar(concept.key))
      expect(navigate).toHaveBeenCalledWith({
        to: "/tasks/$taskKey",
        params: { taskKey: concept.key },
      })
    })

    it("puts a dragged bar back when the drag is cancelled with Escape", () => {
      renderGantt()
      const element = bar(concept.key)

      fireEvent.pointerDown(element, { button: 0, pointerId: 1, clientX: 100 })
      fireEvent.pointerMove(element, { pointerId: 1, clientX: 100 + 4 * DAY })
      fireEvent.keyDown(window, { key: "Escape" })
      fireEvent.pointerUp(element, { pointerId: 1, clientX: 100 + 4 * DAY })

      expect(bar(concept.key).getAttribute("aria-label")).toContain(
        "19.10.2026 – 23.10.2026",
      )
      expect(mutations.updateTask).not.toHaveBeenCalled()
    })

    it("gives an undated task the days dragged over on its track", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 20, 12) })
      const undated = task("n", "Ohne Termin")
      queries.tasks = loaded([concept, undated])
      renderGantt()
      // The range starts on Monday, 5.10.: two weeks before the earliest date, 19.10.
      const track = screen
        .getByText("Ohne Termin")
        .closest("[data-row]")
        ?.querySelector<HTMLElement>("[data-track]")
      if (!track) throw new Error("no track")

      fireEvent.pointerDown(track, {
        button: 0,
        pointerId: 1,
        clientX: 14 * DAY + 6,
      })
      fireEvent.pointerMove(track, { pointerId: 1, clientX: 17 * DAY + 6 })
      fireEvent.pointerUp(track, { pointerId: 1, clientX: 17 * DAY + 6 })

      await vi.waitFor(() =>
        expect(mutations.updateTask).toHaveBeenCalledWith(undated.id, {
          start_date: "2026-10-19",
          due_date: "2026-10-22",
        }),
      )
    })

    it("removes a bar's dates from its menu, and the toast puts them back", async () => {
      mutations.updateTask.mockResolvedValue(concept)
      renderGantt()

      fireEvent.contextMenu(bar(concept.key))
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "Termine entfernen" }),
      )

      await vi.waitFor(() => expect(toast.success).toHaveBeenCalled())
      expect(mutations.updateTask).toHaveBeenCalledExactlyOnceWith(concept.id, {
        start_date: null,
        due_date: null,
      })
      const [title, options] = vi.mocked(toast.success).mock.calls[0] ?? []
      expect(title).toBe(`Termine von ${concept.key} entfernt.`)
      const { action } = options as unknown as {
        action: { onClick: () => void }
      }
      act(() => action.onClick())
      await vi.waitFor(() =>
        expect(mutations.updateTask).toHaveBeenLastCalledWith(concept.id, {
          start_date: "2026-10-19",
          due_date: "2026-10-23",
        }),
      )
    })

    it("removes a bar's dates with Delete, without a toast when saving fails", async () => {
      renderGantt()

      press(bar(docs.key), "Delete")

      await vi.waitFor(() =>
        expect(mutations.updateTask).toHaveBeenCalledExactlyOnceWith(docs.id, {
          start_date: null,
          due_date: null,
        }),
      )
      expect(toast.success).not.toHaveBeenCalled()
    })

    it("opens the menu on a long press, and lifting the finger doesn't open the task", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      renderGantt()
      const touch = { pointerId: 1, pointerType: "touch", button: 0 }
      // The open menu hides the rest from queries.
      const element = bar(concept.key)

      fireEvent.pointerDown(element, touch)
      fireEvent.touchStart(element, {
        touches: [{ clientX: 100, clientY: 10 }],
      })
      await act(() => vi.advanceTimersByTimeAsync(600))
      fireEvent.touchEnd(element)
      fireEvent.click(element)

      expect(
        screen.getByRole("menuitem", { name: "Termine entfernen" }),
      ).toBeInTheDocument()
      expect(navigate).not.toHaveBeenCalled()

      // The next tap opens it again.
      fireEvent.pointerDown(element, touch)
      fireEvent.click(element)
      expect(navigate).toHaveBeenCalledOnce()
    })

    it("has no menu on a parent's bar from its subtasks' dates", () => {
      renderGantt()

      fireEvent.contextMenu(bar(design.key))

      expect(screen.queryByRole("menuitem")).toBeNull()
    })

    it("doesn't edit an archived project's tasks", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      const { container } = renderGantt(
        {},
        { ...project, archived_at: "2026-10-01T00:00:00Z" },
      )

      expect(container.querySelector("[data-grip]")).toBeNull()
      expect(bar(concept.key)).not.toHaveAttribute("aria-describedby")
      press(bar(concept.key), "ArrowRight")
      fireEvent.pointerDown(bar(concept.key), {
        button: 0,
        pointerId: 1,
        clientX: 100,
      })
      fireEvent.pointerMove(bar(concept.key), { pointerId: 1, clientX: 160 })
      fireEvent.pointerUp(bar(concept.key), { pointerId: 1, clientX: 160 })
      press(bar(concept.key), "Delete")
      fireEvent.contextMenu(bar(concept.key))
      await act(() => vi.advanceTimersByTimeAsync(1000))

      expect(screen.queryByRole("menuitem")).toBeNull()
      expect(mutations.updateTask).not.toHaveBeenCalled()
      expect(bar(concept.key).getAttribute("aria-label")).toContain(
        "19.10.2026 – 23.10.2026",
      )
    })
  })
  describe("dependencies", () => {
    // Rows (closed tasks hidden): Konzept, Umsetzung, Launch, Design, Entwürfe,
    // Abstimmung, Doku; each 56 px high. Not laid out, the pointer's y is the row's.
    const rowY = (row: number) => row * 56 + 28
    const DOKU = 6

    function dot(key: string): HTMLElement {
      const found =
        bar(key).parentElement?.querySelector<HTMLElement>("[data-connector]")
      if (!found) throw new Error(`no connector dot for ${key}`)
      return found
    }

    function drawLink(from: string, toRow: number) {
      const element = dot(from)
      fireEvent.pointerDown(element, {
        button: 0,
        pointerId: 1,
        clientX: 200,
        clientY: rowY(0),
      })
      fireEvent.pointerMove(element, {
        pointerId: 1,
        clientX: 400,
        clientY: rowY(toRow),
      })
      return element
    }

    it("makes the task a link is drawn from the blocker of the one it's dropped on", async () => {
      const { container } = renderGantt()

      const element = drawLink(concept.key, DOKU)
      // A line follows the pointer; the target is highlighted, tasks that can't take the
      // link (already linked, or a circle) are dimmed.
      expect(container.querySelector("[data-link-preview]")).not.toBeNull()
      expect(bar(docs.key).dataset.link).toBe("over")
      expect(bar(concept.key).dataset.link).toBe("source")
      expect(bar(build.key).dataset.link).toBe("dimmed")
      fireEvent.pointerUp(element, {
        pointerId: 1,
        clientX: 400,
        clientY: rowY(DOKU),
      })

      expect(mutations.updateTask).toHaveBeenCalledExactlyOnceWith(docs.id, {
        add_blocker_ids: [concept.id],
      })
      // Shown at once, the drag over.
      expect(container.querySelector('[data-edge="a-d"]')).not.toBeNull()
      expect(container.querySelector("[data-link-preview]")).toBeNull()
      expect(bar(docs.key).dataset.link).toBeUndefined()
      // Pressing the dot didn't move the bar.
      await act(() => Promise.resolve())
      expect(mutations.updateTask).toHaveBeenCalledTimes(1)
      expect(navigate).not.toHaveBeenCalled()
    })

    it("doesn't take a drop that would close a circle or repeat a link", () => {
      renderGantt()

      // Launch waits on Umsetzung, which waits on Konzept.
      let element = drawLink(launch.key, 0)
      expect(bar(concept.key).dataset.link).toBe("dimmed")
      fireEvent.pointerUp(element, {
        pointerId: 1,
        clientX: 400,
        clientY: rowY(0),
      })
      // Umsetzung already waits on Konzept.
      element = drawLink(concept.key, 1)
      expect(bar(build.key).dataset.link).toBe("dimmed")
      fireEvent.pointerUp(element, {
        pointerId: 1,
        clientX: 400,
        clientY: rowY(1),
      })
      // Escape cancels a valid one.
      element = drawLink(concept.key, DOKU)
      fireEvent.keyDown(window, { key: "Escape" })
      fireEvent.pointerUp(element, {
        pointerId: 1,
        clientX: 400,
        clientY: rowY(DOKU),
      })

      expect(mutations.updateTask).not.toHaveBeenCalled()
      expect(bar(docs.key).dataset.link).toBeUndefined()
    })

    it("ends a link being drawn when the chart goes away", () => {
      const { unmount } = renderGantt()

      drawLink(concept.key, DOKU)
      unmount()

      // Escape is free again for whatever comes next (a dialog, say).
      expect(fireEvent.keyDown(window, { key: "Escape" })).toBe(true)
    })

    it("removes a link from its arrow's popover", async () => {
      const { container } = renderGantt()

      const arrow = screen.getByRole("button", {
        name: `${concept.key} blockiert ${build.key}`,
      })
      fireEvent.keyDown(arrow, { key: "Enter" })
      fireEvent.click(
        await screen.findByRole("button", { name: "Abhängigkeit entfernen" }),
      )

      expect(mutations.updateTask).toHaveBeenCalledExactlyOnceWith(build.id, {
        remove_blocker_ids: [concept.id],
      })
      expect(container.querySelector('[data-edge="a-b"]')).toBeNull()
    })

    it("only shows the links in an archived project", async () => {
      const { container } = renderGantt(
        {},
        { ...project, archived_at: "2026-10-01T00:00:00Z" },
      )

      expect(container.querySelector("[data-connector]")).toBeNull()
      fireEvent.click(
        screen.getByRole("button", {
          name: `${concept.key} blockiert ${build.key}`,
        }),
      )
      expect(await screen.findByText("Abhängigkeit")).toBeVisible()
      expect(
        screen.queryByRole("button", { name: "Abhängigkeit entfernen" }),
      ).toBeNull()
    })
  })

  describe("absences", () => {
    const anna: UserRef = { id: "anna", name: "Anna Muster", avatar_url: null }

    function absence(
      id: string,
      fields: Partial<AbsenceRead> & Pick<AbsenceRead, "start_date">,
    ): AbsenceRead {
      return {
        id,
        user: anna,
        kind: "vacation",
        end_date: fields.start_date,
        partial_days: [],
        note: "",
        archived_at: null,
        created_at: "2026-10-01T00:00:00Z",
        ...fields,
      }
    }

    const away = [
      // Over Umsetzung's due date (06.11.).
      absence("vacation", { start_date: "2026-11-02", end_date: "2026-11-06" }),
      absence("doctor", {
        kind: "other",
        start_date: "2026-10-28",
        partial_days: [
          {
            date: "2026-10-28",
            start: "08:00:00",
            end: "12:00:00",
            minutes: 240,
          },
        ],
      }),
      // During Konzept, which has no assignee.
      absence("sick", { kind: "sick", start_date: "2026-10-20" }),
    ]

    beforeEach(() => {
      queries.tasks = loaded(
        all.map((shown) =>
          shown.id === build.id ? { ...shown, assignees: [anna] } : shown,
        ),
      )
      queries.absences = { data: away }
    })

    it("asks for the absences in the chart's range", () => {
      renderGantt()
      const [params] = queries.absenceParams as {
        date_from: string
        date_to: string
      }[]
      // From before Konzept's start (19.10.) to after Launch (10.11.).
      expect(params?.date_from.localeCompare("2026-10-19")).toBe(-1)
      expect(params?.date_to.localeCompare("2026-11-10")).toBe(1)
    })

    it("hatches the days an assignee is away and warns about the due date", async () => {
      renderGantt()
      const buildBar = bar(build.key)

      const hatched = [...buildBar.querySelectorAll("[data-absence]")].map(
        (run) => run.getAttribute("data-absence"),
      )
      expect(hatched).toEqual(["partial", "whole"])
      expect(buildBar).toHaveAccessibleName(
        `${build.key} Umsetzung, 26.10.2026 – 06.11.2026. Anna Muster ist am Fälligkeitsdatum abwesend`,
      )

      fireEvent.focus(buildBar)
      expect(
        await screen.findByText(
          "Anna Muster: Urlaub 02.11.2026 – 06.11.2026",
          {},
          { timeout: 2000 },
        ),
      ).toBeVisible()
      expect(
        screen.getByText("Anna Muster: Sonstiges 28.10.2026, 08:00–12:00"),
      ).toBeVisible()
      expect(
        screen.getByText("Anna Muster ist am Fälligkeitsdatum abwesend", {
          selector: "span",
        }),
      ).toBeVisible()
    })

    it("shows nothing on a task without assignees", () => {
      renderGantt()
      const conceptBar = bar(concept.key)

      expect(conceptBar.querySelector("[data-absence]")).toBeNull()
      expect(conceptBar.getAttribute("aria-label")).toBe(
        `${concept.key} Konzept, 19.10.2026 – 23.10.2026`,
      )
    })

    it("draws the chart before the absences arrive", () => {
      queries.absences = { data: undefined, isPending: true }
      const { container } = renderGantt()

      expect(bar(build.key).dataset.shape).toBe("bar")
      expect(container.querySelector("[data-absence]")).toBeNull()
    })
  })
})
