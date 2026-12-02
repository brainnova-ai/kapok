import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useSyncExternalStore } from "react"

import type { NotificationRead } from "@/api/generated/model"
import {
  useListNotifications,
  useReadNotifications,
} from "@/api/generated/notifications/notifications"

/** The bell's list and count, after a notification was read or unread. Notifications
 *  are read by clicking them (in the bell or their toast), "Alle gelesen", or by seeing
 *  what they are about (`useReadWhileViewing`). */
export function invalidateNotifications(
  queryClient: QueryClient,
): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => {
      const [first] = query.queryKey
      return typeof first === "string" && first.startsWith("/api/notifications")
    },
  })
}

/** What is open: a task's page or a project's own chat. */
export type ViewedPlace = { taskId: string } | { projectId: string }

/** Due-date reminders stay until the task is dealt with, even when it was opened. */
const REMINDERS: NotificationRead["kind"][] = ["due_soon", "overdue"]

/** Whether seeing this place reads the notification: news on the task (not its
 *  reminders), or a message in the project's own chat (not its budget). Matches what
 *  `POST /api/notifications/read` marks for the same place. */
export function readByViewing(
  notification: NotificationRead,
  place: ViewedPlace,
): boolean {
  if ("taskId" in place)
    return (
      notification.task?.id === place.taskId &&
      !REMINDERS.includes(notification.kind)
    )
  return (
    notification.project?.id === place.projectId &&
    notification.task === null &&
    notification.comment !== null
  )
}

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange)
  return () => document.removeEventListener("visibilitychange", onChange)
}

/** Whether this browser tab is the one being looked at. */
function useTabVisible(): boolean {
  return useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState === "visible",
  )
}

/** Reads your notifications about the open task or project chat: on opening it, and
 *  for news arriving while it is on screen. A tab in the background reads nothing, so
 *  its title keeps counting until you come back. Asks the server only for notifications
 *  it hasn't sent yet (the list reloads only after the answer). */
export function useReadWhileViewing(place: ViewedPlace): void {
  const queryClient = useQueryClient()
  const visible = useTabVisible()
  const unread = useListNotifications(
    { unread_only: true, limit: 100 },
    { query: { enabled: visible } },
  )
  const { mutate } = useReadNotifications()
  const sent = useRef(new Set<string>())
  const fresh = visible
    ? (unread.data ?? [])
        .filter((n) => readByViewing(n, place) && !sent.current.has(n.id))
        .map((n) => n.id)
    : []
  const key = "taskId" in place ? place.taskId : place.projectId
  const freshIds = fresh.join()

  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` and `fresh` are new each render; `key` and `freshIds` stand for them
  useEffect(() => {
    // Checked again here: React may run an effect twice for one render.
    const ids = fresh.filter((id) => !sent.current.has(id))
    if (ids.length === 0) return
    for (const id of ids) sent.current.add(id)
    mutate(
      {
        params:
          "taskId" in place
            ? { task_id: place.taskId }
            : { project_id: place.projectId },
      },
      {
        onSuccess: () => void invalidateNotifications(queryClient),
        // Not read after all: try again with the next list.
        onError: () => {
          for (const id of ids) sent.current.delete(id)
        },
      },
    )
  }, [freshIds, key, mutate, queryClient])
}
