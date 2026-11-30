import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"

import { getGetMeQueryKey } from "./generated/users/users"

// Which queries a change to a backend table can affect, by query key prefix (the
// generated hooks use the request path as the first key part). Unknown tables
// refresh everything.
const QUERIES_BY_TABLE: Record<string, readonly string[]> = {
  // Billed periods carry the customer's name.
  customers: [
    "/api/customers",
    "/api/projects",
    "/api/time-entries",
    "/api/reports",
    "/api/search",
    "/api/billed-periods",
    "/api/workload",
  ],
  // A task's lock depends on its project's customer.
  projects: [
    "/api/projects",
    "/api/views",
    "/api/favorite-tasks",
    "/api/tasks",
    "/api/time-entries",
    "/api/reports",
    "/api/comments",
    "/api/notifications",
    "/api/search",
    "/api/billed-periods",
    "/api/workload",
  ],
  // Projects carry the estimate totals; the plan is made of open tasks.
  tasks: [
    "/api/tasks",
    "/api/favorite-tasks",
    "/api/time-entries",
    "/api/reports",
    "/api/notifications",
    "/api/projects",
    "/api/search",
    "/api/workload",
    "/api/feedback",
    // The project's files leave out archived tasks and name their task.
    "/api/files",
  ],
  // Who works on a task (usually announced as a change to `tasks`).
  task_assignees: [
    "/api/tasks",
    "/api/reports",
    "/api/search",
    "/api/workload",
  ],
  // Who is responsible for a project (usually announced as a change to `projects`).
  project_owners: ["/api/projects"],
  // Reports carry the cost and margin columns.
  cost_rates: ["/api/cost-rates", "/api/reports"],
  activity_events: ["/api/tasks"],
  api_tokens: ["/api/tokens"],
  // Signing in and out; nothing on screen shows sessions.
  user_sessions: [],
  // "Blocked by" links: shown on both tasks, the "Blockiert" filter and the plan.
  task_blockers: ["/api/tasks", "/api/workload"],
  // Locks change what can be edited.
  billed_periods: ["/api/billed-periods", "/api/time-entries", "/api/reports"],
  // Tasks and projects carry the logged minutes; the plan counts what's left; budget
  // notifications come with the usage and show its forecast.
  time_entries: [
    "/api/time-entries",
    // Which appointments are booked, and the task their series goes on.
    "/api/calendar/events",
    "/api/reports",
    "/api/tasks",
    "/api/projects",
    "/api/capacity",
    "/api/workload",
    "/api/notifications",
  ],
  // Capacity counts logged time, absences and weekly hours, and so does the plan.
  work_schedules: ["/api/work-schedules", "/api/capacity", "/api/workload"],
  absences: ["/api/absences", "/api/capacity", "/api/workload"],
  // Reservations are planned demand.
  allocations: ["/api/allocations", "/api/workload"],
  comments: ["/api/comments", "/api/notifications", "/api/search"],
  // Reactions show under the message; the author is told.
  comment_reactions: ["/api/comments", "/api/notifications"],
  notifications: ["/api/notifications"],
  saved_views: ["/api/views"],
  favorite_tasks: ["/api/favorite-tasks"],
  // Feedback on kapok (its tasks announce `tasks`).
  feedback_items: ["/api/feedback"],
  // A task's category is only its id; the names come from here.
  categories: ["/api/categories"],
  // Files attached to tasks (images in texts show only through the text).
  files: ["/api/files"],
  // A project's notes ("Notizen" tab).
  project_notes: ["/api/project-notes"],
  // Pull requests, branches and commits on GitHub that name a task (the webhook's).
  github_links: ["/api/github"],
  // Your Google Calendar connection (its state in the user menu); kapok's events in it
  // show nowhere in the app. The day plan counts the appointments of those connected.
  calendar_connections: ["/api/calendar", "/api/workload"],
  absence_calendar_events: [],
}

// Changes arrive in bursts (one per table in a transaction); refetch once per burst.
const DEBOUNCE_MS = 100

/** The query key prefixes to refresh after changes to `tables`, or "all". */
export function queryPrefixesFor(tables: Iterable<string>): string[] | "all" {
  const prefixes = new Set<string>()
  for (const table of tables) {
    const affected = QUERIES_BY_TABLE[table]
    if (affected === undefined) return "all"
    for (const prefix of affected) prefixes.add(prefix)
  }
  return [...prefixes]
}

/** Refreshes the queries that changes to `tables` can affect. Mutations call it so their
 *  own change shows without waiting for the server's event. */
export function invalidateTables(
  queryClient: QueryClient,
  tables: Iterable<string>,
): Promise<void> {
  return refresh(queryClient, queryPrefixesFor(tables))
}

// The forecast fills everyone's capacity for a year, and every task list shows it: it
// refreshes at most once a minute, however many changes come in (the first at once, the
// rest together at the end of the minute).
const FORECAST = "/api/workload/forecast"
const FORECAST_EVERY_MS = 60 * 1000

const forecastThrottles = new WeakMap<
  QueryClient,
  { last: number; timer?: ReturnType<typeof setTimeout> }
>()

function refreshForecast(queryClient: QueryClient): void {
  const throttle = forecastThrottles.get(queryClient) ?? {
    last: Number.NEGATIVE_INFINITY,
  }
  forecastThrottles.set(queryClient, throttle)
  if (throttle.timer !== undefined) return // due at the end of the minute anyway
  const run = () => {
    throttle.timer = undefined
    throttle.last = Date.now()
    void queryClient.invalidateQueries({ queryKey: [FORECAST] })
  }
  const wait = throttle.last + FORECAST_EVERY_MS - Date.now()
  if (wait <= 0) run()
  else throttle.timer = setTimeout(run, wait)
}

/** Refetches the queries under `prefixes` (see queryPrefixesFor), or all of them. */
export function refresh(queryClient: QueryClient, prefixes: string[] | "all") {
  if (prefixes === "all") return queryClient.invalidateQueries()
  const affected = (key: string) =>
    prefixes.some((prefix) => key.startsWith(prefix))
  if (affected(FORECAST)) refreshForecast(queryClient)
  return queryClient.invalidateQueries({
    predicate: (query) => {
      const [first] = query.queryKey
      return (
        typeof first === "string" &&
        !first.startsWith(FORECAST) &&
        affected(first)
      )
    },
  })
}

function tableOf(event: MessageEvent<string>): string | undefined {
  try {
    const data: unknown = JSON.parse(event.data)
    if (typeof data === "object" && data !== null && "table" in data) {
      return typeof data.table === "string" ? data.table : undefined
    }
  } catch {
    // ignore malformed events
  }
  return undefined
}

/** Waits before opening a stream the server ended, by attempt (the last one repeats). */
export const RECONNECT_MS = [1000, 2000, 5000, 10_000, 30_000]

/** Keeps every open query fresh: the server announces each committed change over
 *  server-sent events (`/api/events`), and the affected queries are refetched. */
export function useLiveUpdates(): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    let source: EventSource
    let attempts = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    const tables = new Set<string>()
    let everything = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let connectedBefore = false

    function flush() {
      timer = undefined
      const prefixes = everything ? "all" : queryPrefixesFor(tables)
      tables.clear()
      everything = false
      void refresh(queryClient, prefixes)
    }

    function schedule() {
      timer ??= setTimeout(flush, DEBOUNCE_MS)
    }

    function connect() {
      // Not a generated hook: EventSource reconnects on its own after a dropped
      // connection, but not after an error answer (see below).
      const current = new EventSource("/api/events")
      source = current
      current.addEventListener("change", (event) => {
        const table = tableOf(event)
        if (table === undefined) everything = true
        else tables.add(table)
        schedule()
      })
      // The server may have missed changes (e.g. its database connection dropped).
      current.addEventListener("resync", () => {
        everything = true
        schedule()
      })
      // After a reconnect, changes made while disconnected are unknown.
      current.addEventListener("open", () => {
        attempts = 0
        if (connectedBefore) {
          everything = true
          schedule()
        }
        connectedBefore = true
      })
      // An error answer (502 while a deploy restarts the app, 401 once the session ran
      // out) closes the stream for good: open a new one after a pause, and check who's
      // signed in, which brings up the sign-in page after a 401.
      current.addEventListener("error", () => {
        if (current.readyState !== EventSource.CLOSED) return
        void queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() })
        const wait = RECONNECT_MS[Math.min(attempts, RECONNECT_MS.length - 1)]
        attempts += 1
        retry = setTimeout(connect, wait)
      })
    }
    connect()

    return () => {
      source.close()
      clearTimeout(timer)
      clearTimeout(retry)
    }
  }, [queryClient])
}
