import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type { NotificationRead } from "@/api/generated/model"
import {
  useListNotifications,
  useUpdateNotification,
} from "@/api/generated/notifications/notifications"
import { commentAnchor } from "@/features/comments/useCommentAnchor"

import { setBellOpen } from "./bell"
import { notificationText } from "./text"
import { invalidateNotifications } from "./useNotifications"

// How many of the latest unread ones are watched; more at once won't all pop up anyway.
const WATCHED = 20
// From this many at once (e.g. after a bulk edit), one summary toast instead of one each.
export const SUMMARY_FROM = 3
// Reminders, budgets and the plan's conflicts come from the state of things, not from
// something someone did: the bell is enough.
const QUIET: ReadonlySet<NotificationRead["kind"]> = new Set([
  "due_soon",
  "overdue",
  "budget",
  "plan_conflicts",
])

/** The notifications to pop up: unread ones not seen before, except the QUIET kinds.
 *  Marks all of `unread` as seen, so each pops up once. */
export function newToasts(
  unread: NotificationRead[],
  seen: Set<string>,
): NotificationRead[] {
  const fresh = unread.filter(
    (notification) =>
      !seen.has(notification.id) && !QUIET.has(notification.kind),
  )
  for (const notification of unread) seen.add(notification.id)
  return fresh
}

/** One toast each, or, from SUMMARY_FROM at once, one that says how many. */
export function toastPlan(
  fresh: NotificationRead[],
): { each: NotificationRead[] } | { summary: number } {
  return fresh.length >= SUMMARY_FROM
    ? { summary: fresh.length }
    : { each: fresh }
}

/** A toast for each new notification, with "Öffnen": opens the task (or project chat)
 *  and marks it read. From SUMMARY_FROM at once, one toast says how many, with "Anzeigen"
 *  to open the bell. What's already unread when the app opens doesn't pop up; that's in
 *  the bell. Mounted once in the app's layout; live updates refresh the list. */
export function NotificationToasts() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const update = useUpdateNotification()
  const unread = useListNotifications({ unread_only: true, limit: WATCHED })
  // null until the first answer, which only fills it: nothing in it is new.
  const seen = useRef<Set<string> | null>(null)

  useEffect(() => {
    const data = unread.data
    if (!data) return
    if (seen.current === null) {
      seen.current = new Set(data.map((notification) => notification.id))
      return
    }
    const plan = toastPlan(newToasts(data, seen.current))
    if ("summary" in plan) {
      toast(t("notifications.toast.many", { count: plan.summary }), {
        action: {
          label: t("notifications.toast.show"),
          onClick: () => setBellOpen(true),
        },
      })
      return
    }
    for (const notification of plan.each) {
      const { task, project, comment } = notification
      const hash = comment ? commentAnchor(comment.id) : undefined
      toast(notificationText(t, notification), {
        description: comment?.excerpt ?? task?.title,
        action: {
          label: t("notifications.open"),
          onClick: () => {
            update.mutate(
              { notificationId: notification.id, data: { read: true } },
              { onSuccess: () => void invalidateNotifications(queryClient) },
            )
            if (task) {
              void navigate({
                to: "/tasks/$taskKey",
                params: { taskKey: task.key },
                hash,
              })
            } else if (project) {
              void navigate({
                to: "/projects/$projectKey",
                params: { projectKey: project.key },
                search: { view: "chat" },
                hash,
              })
            }
          },
        },
      })
    }
  }, [unread.data, t, navigate, update, queryClient])

  return null
}
