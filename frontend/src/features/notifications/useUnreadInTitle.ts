import { useEffect } from "react"

import { useGetUnreadNotificationCount } from "@/api/generated/notifications/notifications"

// "(3) " in front of the title: what was put there before.
const COUNT_PREFIX = /^\(\d+\+?\) /

/** The bell's number in the browser tab, e.g. "(3) kapok", so news show in
 *  other tabs too. Works in every browser (it's the page's title). */
export function useUnreadInTitle() {
  const unread = useGetUnreadNotificationCount().data?.count ?? 0
  useEffect(() => {
    const title = document.title.replace(COUNT_PREFIX, "")
    document.title =
      unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${title}` : title
  }, [unread])
}
