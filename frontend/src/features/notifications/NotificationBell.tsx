import { keepPreviousData, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  AtSignIcon,
  BellIcon,
  CalendarClockIcon,
  CalendarX2Icon,
  ChartGanttIcon,
  CheckIcon,
  CircleDotIcon,
  GaugeIcon,
  LockOpenIcon,
  type LucideIcon,
  MailIcon,
  MessageSquareIcon,
  SmilePlusIcon,
  UserPlusIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { useTranslation } from "react-i18next"

import type { NotificationKind, NotificationRead } from "@/api/generated/model"
import {
  useGetUnreadNotificationCount,
  useListNotifications,
  useReadNotifications,
  useUpdateNotification,
} from "@/api/generated/notifications/notifications"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { SidebarGroupAction } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { commentAnchor } from "@/features/comments/useCommentAnchor"
import { MascotEmptyState } from "@/features/mascot/MascotEmptyState"
import { useMascot } from "@/features/mascot/preference"
import { ProjectDot } from "@/features/projects/color"
import { UserAvatar } from "@/features/tasks/Assignees"
import { formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"

import { type BellPlace, setBellOpen, useBellOpen, useBellShown } from "./bell"
import { notificationContext, notificationText } from "./text"
import { invalidateNotifications } from "./useNotifications"

const UNREAD = "unread"
const ALL = "all"

const kindIcons: Record<NotificationKind, LucideIcon> = {
  mention: AtSignIcon,
  assigned: UserPlusIcon,
  status: CircleDotIcon,
  comment: MessageSquareIcon,
  reaction: SmilePlusIcon,
  due_soon: CalendarClockIcon,
  overdue: CalendarX2Icon,
  budget: GaugeIcon,
  plan_conflicts: ChartGanttIcon,
  unblocked: LockOpenIcon,
}

// One page of the list; "Mehr anzeigen" asks for another.
const PAGE = 50

/** A bell: what happened for you (mentions, assignments, status changes and comments on
 *  tasks you're involved in, tasks due soon or overdue, budgets running out, conflicts
 *  in the coming week's plan), newest first, a page at a time. One in the top bar, one
 *  next to "Mein Bereich" in the sidebar, where it's seen more: only one of them shows
 *  at a time (the sidebar's while the sidebar is open, see useBellShown). */
export function NotificationBell({ place = "topbar" }: { place?: BellPlace }) {
  return useBellShown(place) ? <Bell place={place} /> : null
}

function Bell({ place }: { place: BellPlace }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const open = useBellOpen(place)
  const setOpen = (next: boolean) => setBellOpen(next, place)
  const inSidebar = place === "sidebar"
  const [filter, setFilter] = useState(UNREAD)
  const [limit, setLimit] = useState(PAGE)
  const unread = useGetUnreadNotificationCount().data?.count ?? 0
  // The shown entries stay while the next page loads.
  const list = useListNotifications(
    { unread_only: filter === UNREAD, limit },
    { query: { enabled: open, placeholderData: keepPreviousData } },
  )
  const readAll = useReadNotifications()
  const label = t("notifications.bell", { count: unread })

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setLimit(PAGE) // next time from the first page again
      }}
    >
      <Hint label={label}>
        <PopoverTrigger
          render={
            inSidebar ? (
              // Left of the "+" for a new task.
              <SidebarGroupAction className="right-16" aria-label={label} />
            ) : (
              <Button
                variant="ghost"
                size="icon-sm"
                className="relative"
                aria-label={label}
              />
            )
          }
        >
          <BellIcon />
          {unread > 0 && (
            <span
              className={cn(
                "bg-cta text-cta-foreground absolute flex items-center justify-center rounded-full font-mono leading-none font-semibold",
                inSidebar
                  ? "-top-1.5 -right-1.5 h-3.5 min-w-3.5 px-0.5 text-[9px]"
                  : "-top-1 -right-1 h-4 min-w-4 px-1 text-[10px]",
              )}
            >
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        align={inSidebar ? "start" : "end"}
        className="w-96 gap-0 p-0"
      >
        {/* With "Alle gelesen" the actions don't fit next to the title: they move below. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
          <h2 className="text-sm font-semibold">{t("notifications.title")}</h2>
          <div className="ml-auto flex items-center gap-1">
            {unread > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  readAll.mutate(
                    {},
                    {
                      onSuccess: () =>
                        void invalidateNotifications(queryClient),
                    },
                  )
                }
              >
                <CheckIcon data-icon="inline-start" />
                {t("notifications.readAll")}
              </Button>
            )}
            <ToggleGroup
              variant="outline"
              size="sm"
              aria-label={t("notifications.filter")}
              value={[filter]}
              onValueChange={(value) => {
                if (value[0]) {
                  setFilter(value[0])
                  setLimit(PAGE)
                }
              }}
            >
              <ToggleGroupItem value={UNREAD}>
                {t("notifications.showUnread")}
              </ToggleGroupItem>
              <ToggleGroupItem value={ALL}>
                {t("notifications.showAll")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>
        <div className="max-h-[60svh] overflow-y-auto">
          {list.isPending ? (
            <div className="flex flex-col gap-2 p-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : list.data?.length === 0 && filter === UNREAD ? (
            <AllRead />
          ) : !list.data || list.data.length === 0 ? (
            <p className="text-muted-foreground flex items-center gap-2 p-4 text-sm">
              <BellIcon className="size-4" />
              {t("notifications.none")}
            </p>
          ) : (
            <ul className="divide-y">
              {list.data.map((notification) => (
                <NotificationItem
                  key={notification.id}
                  notification={notification}
                  onOpen={() => setOpen(false)}
                />
              ))}
            </ul>
          )}
          {/* A full page means there may be more. */}
          {list.data && list.data.length >= limit && (
            <div className="border-t p-2">
              <Button
                variant="ghost"
                size="sm"
                className="w-full"
                disabled={list.isFetching}
                onClick={() => setLimit(limit + PAGE)}
              >
                {t("notifications.showMore")}
              </Button>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Nothing unread: Fauli dozes (when the user likes him around). */
export function AllRead() {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  return (
    <MascotEmptyState
      pose="sleep"
      scale={4}
      className="gap-3 p-6"
      title={t("notifications.noneUnread")}
      description={
        showAmbient
          ? t("mascot.empty.notifications.descriptionFauli")
          : t("mascot.empty.notifications.description")
      }
    />
  )
}

function NotificationItem({
  notification,
  onOpen,
}: {
  notification: NotificationRead
  onOpen: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const update = useUpdateNotification()
  const unread = notification.read_at === null
  const Icon = kindIcons[notification.kind]
  const { project, comment } = notification

  function setRead(read: boolean) {
    update.mutate(
      { notificationId: notification.id, data: { read } },
      { onSuccess: () => void invalidateNotifications(queryClient) },
    )
  }

  function opened() {
    if (unread) setRead(true)
    onOpen()
  }

  const text = notificationText(t, notification)
  const body = (
    <>
      <span className="relative mt-0.5 shrink-0">
        {notification.actor ? (
          <UserAvatar user={notification.actor} className="size-7" />
        ) : (
          <span className="bg-muted flex size-7 items-center justify-center rounded-full">
            <Icon className="size-3.5" />
          </span>
        )}
        {notification.actor && (
          <span className="bg-popover absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full">
            <Icon className="text-muted-foreground size-3" />
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("text-sm", unread && "font-medium")}>{text}</span>
        <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
          {project && <ProjectDot color={project.color} className="size-1.5" />}
          <span className="truncate">
            {notificationContext(t, notification)}
          </span>
        </span>
        {comment && (
          <span className="text-muted-foreground line-clamp-2 text-xs">
            {comment.excerpt}
          </span>
        )}
        <time
          dateTime={notification.created_at}
          className="text-muted-foreground text-xs"
        >
          {formatDateTime(notification.created_at)}
        </time>
      </span>
    </>
  )

  return (
    <li className={cn("flex items-start gap-2 p-3", unread && "bg-accent/40")}>
      <NotificationLink notification={notification} onClick={opened}>
        {body}
      </NotificationLink>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={
                unread
                  ? t("notifications.markRead")
                  : t("notifications.markUnread")
              }
              onClick={() => setRead(unread)}
            />
          }
        >
          {unread ? <CheckIcon /> : <MailIcon />}
        </TooltipTrigger>
        <TooltipContent>
          {unread ? t("notifications.markRead") : t("notifications.markUnread")}
        </TooltipContent>
      </Tooltip>
    </li>
  )
}

/** Where a notification leads: its task (at the comment), the project chat, the project
 *  (its budget), or the plan at its week with the conflicts open. */
function NotificationLink({
  notification,
  onClick,
  children,
}: {
  notification: NotificationRead
  onClick: () => void
  children: ReactNode
}) {
  const { task, project, comment, plan } = notification
  const hash = comment ? commentAnchor(comment.id) : undefined
  const className =
    "flex min-w-0 flex-1 items-start gap-3 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
  if (task) {
    return (
      <Link
        to="/tasks/$taskKey"
        params={{ taskKey: task.key }}
        hash={hash}
        className={className}
        onClick={onClick}
      >
        {children}
      </Link>
    )
  }
  if (plan) {
    return (
      <Link
        to="/planning"
        search={{ from: plan.week, conflicts: true }}
        className={className}
        onClick={onClick}
      >
        {children}
      </Link>
    )
  }
  if (!project) return <span className={className}>{children}</span>
  return (
    <Link
      to="/projects/$projectKey"
      params={{ projectKey: project.key }}
      search={comment ? { view: "chat" } : undefined}
      hash={hash}
      className={className}
      onClick={onClick}
    >
      {children}
    </Link>
  )
}
