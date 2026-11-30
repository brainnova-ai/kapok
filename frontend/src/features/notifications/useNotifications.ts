import type { QueryClient } from "@tanstack/react-query"

/** The bell's list and count, after a notification was read or unread. Notifications
 *  are only read by clicking them (in the bell or their toast) or "Alle gelesen"; just
 *  having the task open doesn't count. */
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
