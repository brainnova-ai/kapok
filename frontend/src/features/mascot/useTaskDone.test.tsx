import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import i18n from "i18next"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { type TaskRead, TaskStatus } from "@/api/generated/model"

import { hideDoneDrop, useDoneDrop } from "./done"
import { reloadMascotSettings, setMascotSettings } from "./preference"
import { doneSubline, useTaskDone } from "./useTaskDone"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const open = vi.hoisted(() => ({
  tasks: [] as { id: string; status: string }[],
}))
vi.mock("@/api/generated/tasks/tasks", () => ({
  getListTasksQueryOptions: () => ({
    queryKey: ["open"],
    queryFn: () => Promise.resolve(open.tasks),
  }),
}))

const t = i18n.getFixedT("de")

const task = {
  id: "a",
  title: "Kontaktformular umsetzen",
  status: TaskStatus.in_progress,
  project: { id: "p", name: "Website-Relaunch" },
} as unknown as TaskRead

beforeEach(() => {
  vi.mocked(toast.success).mockClear()
  open.tasks = []
})

afterEach(() => {
  localStorage.clear()
  reloadMascotSettings()
  hideDoneDrop()
})

describe("doneSubline", () => {
  it("says how much is left, or that In progress emptied", () => {
    const project = "Website-Relaunch"
    expect(doneSubline(t, { openLeft: 3, groupEmptied: false }, project)).toBe(
      "Noch 3 offen in Website-Relaunch",
    )
    expect(doneSubline(t, { openLeft: 0, groupEmptied: false }, project)).toBe(
      "Nichts mehr offen in Website-Relaunch.",
    )
    expect(doneSubline(t, { openLeft: 2, groupEmptied: true }, project)).toBe(
      "In Arbeit ist jetzt leer. Gönn dir einen Kaffee.",
    )
  })
})

function renderDone() {
  const queryClient = new QueryClient()
  return renderHook(() => ({ done: useTaskDone(), drop: useDoneDrop() }), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
}

type ToastOptions = {
  description?: string
  icon?: unknown
  action: { label: string; onClick: () => void }
}

function lastToast() {
  const [title, options] = vi.mocked(toast.success).mock.calls.at(-1) ?? []
  return { title, options: options as unknown as ToastOptions }
}

describe("useTaskDone", () => {
  it("toasts with Fauli, drops him in, and undoes", async () => {
    open.tasks = [{ id: "b", status: TaskStatus.not_started }]
    const undo = vi.fn(() => Promise.resolve())
    const { result } = renderDone()
    await act(() => result.current.done(task)(undo))

    const { title, options } = lastToast()
    expect(title).toBe("„Kontaktformular umsetzen“ erledigt")
    expect(options.description).toBe(
      "In Arbeit ist jetzt leer. Gönn dir einen Kaffee.",
    )
    expect(options.icon).toBeDefined()
    expect(result.current.drop).toMatchObject({ groupEmptied: true })

    act(() => options.action.onClick())
    expect(undo).toHaveBeenCalledOnce()
    expect(result.current.drop).toBeNull()
  })

  it("undo hides only its own drop, not a later one", async () => {
    const { result } = renderDone()
    await act(() => result.current.done(task)(() => Promise.resolve()))
    const first = lastToast().options
    const other = { ...task, id: "b" } as TaskRead
    await act(() => result.current.done(other)(() => Promise.resolve()))
    const second = result.current.drop
    expect(second).not.toBeNull()

    act(() => first.action.onClick())
    expect(result.current.drop).toBe(second)
  })

  it("keeps the plain toast with undo when Fauli is off", async () => {
    setMascotSettings({ mascot: "off" })
    open.tasks = [{ id: "b", status: TaskStatus.in_progress }]
    const { result } = renderDone()
    await act(() => result.current.done(task)(() => Promise.resolve()))

    const { options } = lastToast()
    expect(options.description).toBe("Noch 1 offen in Website-Relaunch")
    expect(options.icon).toBeUndefined()
    expect(options.action.label).toBe("Rückgängig")
    expect(result.current.drop).toBeNull()
  })
})
