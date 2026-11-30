import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  invalidateTables,
  queryPrefixesFor,
  RECONNECT_MS,
  useLiveUpdates,
} from "./liveUpdates"

describe("queryPrefixesFor", () => {
  it("merges the queries of all changed tables", () => {
    expect(queryPrefixesFor(["comments", "notifications"])).toEqual([
      "/api/comments",
      "/api/notifications",
      "/api/search",
    ])
  })

  it("refreshes time, reports, logged minutes and budgets when time entries change", () => {
    expect(queryPrefixesFor(["time_entries"])).toEqual([
      "/api/time-entries",
      "/api/calendar/events",
      "/api/reports",
      "/api/tasks",
      "/api/projects",
      "/api/capacity",
      "/api/workload",
      "/api/notifications",
    ])
  })

  it.each([
    "tasks",
    "task_assignees",
    "task_blockers",
    "time_entries",
    "work_schedules",
    "absences",
    "projects",
    "customers",
    "allocations",
  ])("refreshes the plan when %s change", (table) => {
    expect(queryPrefixesFor([table])).toContain("/api/workload")
  })

  it("refreshes the entries when a month is locked or unlocked", () => {
    expect(queryPrefixesFor(["billed_periods"])).toEqual([
      "/api/billed-periods",
      "/api/time-entries",
      "/api/reports",
    ])
  })

  // A task's lock follows its project's customer, and locks carry the customer's name.
  it.each(["projects", "customers"])(
    "refreshes the locks when %s change",
    (table) => {
      expect(queryPrefixesFor([table])).toContain("/api/billed-periods")
    },
  )

  it("refreshes a project's reservations and the plan when they change", () => {
    expect(queryPrefixesFor(["allocations"])).toEqual([
      "/api/allocations",
      "/api/workload",
    ])
  })

  it("refreshes the project totals when tasks change", () => {
    expect(queryPrefixesFor(["tasks"])).toContain("/api/projects")
  })

  it("refreshes everything for unknown tables", () => {
    expect(queryPrefixesFor(["tasks", "users"])).toBe("all")
  })

  it("refreshes nothing without changes", () => {
    expect(queryPrefixesFor([])).toEqual([])
  })
})

describe("invalidateTables", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function clientWith(...paths: string[]): QueryClient {
    const queryClient = new QueryClient()
    for (const path of paths) queryClient.setQueryData([path, { page: 1 }], [])
    return queryClient
  }

  function invalidated(queryClient: QueryClient): string[] {
    return queryClient
      .getQueryCache()
      .findAll({ predicate: (query) => query.state.isInvalidated })
      .map((query) => String(query.queryKey[0]))
      .sort()
  }

  it("invalidates the queries the tables affect, by key prefix", async () => {
    const queryClient = clientWith(
      "/api/billed-periods",
      "/api/time-entries/running",
      "/api/reports/time",
      "/api/customers",
      "/api/comments",
    )
    await invalidateTables(queryClient, ["billed_periods"])
    expect(invalidated(queryClient)).toEqual([
      "/api/billed-periods",
      "/api/reports/time",
      "/api/time-entries/running",
    ])
  })

  // The due-date forecast is under the plan's path, so it refreshes with it.
  it("invalidates the forecast with the plan", async () => {
    const queryClient = clientWith(
      "/api/workload/forecast",
      "/api/workload",
      "/api/customers",
    )
    await invalidateTables(queryClient, ["absences"])
    expect(invalidated(queryClient)).toEqual([
      "/api/workload",
      "/api/workload/forecast",
    ])
  })

  it("refreshes the forecast at most once a minute, the rest at its end", async () => {
    vi.useFakeTimers()
    const queryClient = clientWith("/api/workload/forecast", "/api/workload")
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const forecastRefreshes = () =>
      invalidate.mock.calls.filter(
        ([filters]) => filters?.queryKey?.[0] === "/api/workload/forecast",
      ).length

    await invalidateTables(queryClient, ["tasks"])
    expect(forecastRefreshes()).toBe(1)
    await invalidateTables(queryClient, ["time_entries"])
    await invalidateTables(queryClient, ["absences"])
    expect(forecastRefreshes()).toBe(1)
    // The plan itself refreshes every time.
    expect(invalidate).toHaveBeenCalledTimes(4)

    vi.advanceTimersByTime(60 * 1000)
    expect(forecastRefreshes()).toBe(2)
    // Nothing changed since: nothing more.
    vi.advanceTimersByTime(5 * 60 * 1000)
    expect(forecastRefreshes()).toBe(2)
  })

  it("invalidates the conflicts and budget plans with the plan", async () => {
    const queryClient = clientWith(
      "/api/workload",
      "/api/workload/conflicts",
      "/api/workload/projects/p1/budget",
      "/api/customers",
    )
    await invalidateTables(queryClient, ["task_assignees"])
    expect(invalidated(queryClient)).toEqual([
      "/api/workload",
      "/api/workload/conflicts",
      "/api/workload/projects/p1/budget",
    ])
  })

  it("invalidates everything for unknown tables", async () => {
    const queryClient = clientWith("/api/customers", "/api/users/me")
    await invalidateTables(queryClient, ["users"])
    expect(invalidated(queryClient)).toEqual([
      "/api/customers",
      "/api/users/me",
    ])
  })
})

describe("useLiveUpdates", () => {
  class FakeEventSource extends EventTarget {
    static readonly CLOSED = 2
    static opened: FakeEventSource[] = []
    readyState = 0
    closed = false
    constructor() {
      super()
      FakeEventSource.opened.push(this)
    }
    close() {
      this.closed = true
      this.readyState = FakeEventSource.CLOSED
    }
    /** The server answered with an error: the browser gives up on this stream. */
    fail() {
      this.readyState = FakeEventSource.CLOSED
      this.dispatchEvent(new Event("error"))
    }
  }

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    FakeEventSource.opened = []
  })

  function render() {
    vi.useFakeTimers()
    vi.stubGlobal("EventSource", FakeEventSource)
    const queryClient = new QueryClient()
    queryClient.setQueryData(["/api/users/me"], { id: "me" })
    const hook = renderHook(() => useLiveUpdates(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    })
    return { queryClient, ...hook }
  }

  it("opens a new stream after an error answer, and checks who's signed in", () => {
    const { queryClient } = render()
    const [first] = FakeEventSource.opened

    first?.fail()

    expect(queryClient.getQueryState(["/api/users/me"])?.isInvalidated).toBe(
      true,
    )
    vi.advanceTimersByTime(RECONNECT_MS[0] ?? 0)
    expect(FakeEventSource.opened).toHaveLength(2)
    // Waits longer each time until one opens.
    FakeEventSource.opened[1]?.fail()
    vi.advanceTimersByTime(RECONNECT_MS[0] ?? 0)
    expect(FakeEventSource.opened).toHaveLength(2)
    vi.advanceTimersByTime(RECONNECT_MS[1] ?? 0)
    expect(FakeEventSource.opened).toHaveLength(3)
  })

  it("leaves a dropped connection to the browser's own retry", () => {
    render()
    const [first] = FakeEventSource.opened

    first?.dispatchEvent(new Event("error")) // still connecting again on its own
    vi.advanceTimersByTime(60_000)

    expect(FakeEventSource.opened).toHaveLength(1)
  })

  it("stops for good when the app goes away", () => {
    const { unmount } = render()
    FakeEventSource.opened[0]?.fail()

    unmount()
    vi.advanceTimersByTime(60_000)

    expect(FakeEventSource.opened).toHaveLength(1)
  })
})
