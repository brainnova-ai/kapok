import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CalendarClockIcon,
  CalendarIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CirclePauseIcon,
  EuroIcon,
  FileTextIcon,
  FolderInputIcon,
  HourglassIcon,
  type LucideIcon,
  OctagonMinusIcon,
  PencilLineIcon,
  PlusIcon,
  RepeatIcon,
  TagIcon,
  UsersIcon,
} from "lucide-react"
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { useTranslation } from "react-i18next"

import { useListTaskActivity } from "@/api/generated/activity/activity"
import { useListComments } from "@/api/generated/comments/comments"
import type { ActivityRead, CommentRead, TaskRead } from "@/api/generated/model"
import { TaskStatus } from "@/api/generated/model"
import { useGetMe } from "@/api/generated/users/users"
import { Button } from "@/components/ui/button"
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker"
import { MessageGroup } from "@/components/ui/message"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusIcon } from "@/features/tasks/status"
import { formatDateTime } from "@/lib/format"

import { CommentEditor } from "./CommentEditor"
import { CommentItem } from "./CommentItem"
import { ComposerDock } from "./ComposerDock"
import { ReplyQuote } from "./ReplyQuote"
import { activityText, buildTimeline } from "./timeline"
import { useCommentAnchor } from "./useCommentAnchor"
import { useCommentMutations } from "./useCommentMutations"

/** The task's conversation: comments, newest last, and a box to write a comment.
 *  The task's history (status changes, dates, ...) folds in between on request. */
export function TaskDiscussion({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const [showHistory, setShowHistory] = useState(false)
  const comments = useListComments({ task_id: task.id })
  const activity = useListTaskActivity(task.id)
  const me = useGetMe()
  const { createComment } = useCommentMutations()
  const [replyTo, setReplyTo] = useState<CommentRead | null>(null)

  const loading = comments.isPending || activity.isPending
  const all = buildTimeline(comments.data ?? [], activity.data ?? [])
  const historyCount = all.filter((item) => item.type === "activity").length
  const items = showHistory
    ? all
    : all.filter((item) => item.type === "comment")
  const sectionRef = useRef<HTMLElement>(null)
  const followNext = useFollowNewItems(sectionRef, items.length, loading)
  useCommentAnchor(!loading)

  return (
    <section ref={sectionRef} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t("comments.title")}</h2>
        {historyCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showHistory}
            onClick={() => setShowHistory((shown) => !shown)}
          >
            {showHistory ? (
              <ChevronDownIcon data-icon="inline-start" />
            ) : (
              <ChevronRightIcon data-icon="inline-start" />
            )}
            {showHistory
              ? t("comments.hideHistory")
              : t("comments.showHistory", { count: historyCount })}
          </Button>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-16 w-full" />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("comments.empty")}</p>
      ) : (
        <MessageGroup className="gap-4">
          {items.map((item) =>
            item.type === "comment" ? (
              <CommentItem
                key={item.id}
                comment={item.comment}
                me={me.data}
                onReply={setReplyTo}
              />
            ) : (
              <ActivityItem key={item.id} event={item.event} />
            ),
          )}
        </MessageGroup>
      )}

      <ComposerDock>
        <CommentEditor
          placeholder={t("comments.placeholder")}
          submitLabel={t("comments.send")}
          focusKey={replyTo?.id ?? null}
          quote={
            replyTo && (
              <ReplyQuote quote={replyTo} onCancel={() => setReplyTo(null)} />
            )
          }
          onSubmit={async (body_md) => {
            // Your own comment always comes into view, wherever you were.
            followNext(true)
            const saved = await createComment({
              task_id: task.id,
              body_md,
              reply_to_id: replyTo?.id ?? null,
            })
            if (!saved) followNext(false)
            else setReplyTo(null)
            return saved !== undefined
          }}
        />
      </ComposerDock>
    </section>
  )
}

/** Keeps new comments in view while the reader is at the bottom of the page (as
 *  in a chat); someone reading further up isn't moved. Returns a setter to bring
 *  the next new item into view regardless. */
function useFollowNewItems(
  /** Any element on the page, to find the scroll area. */
  pageRef: RefObject<HTMLElement | null>,
  count: number,
  loading: boolean,
): (follow: boolean) => void {
  const atBottom = useRef(false)
  const forced = useRef(false)
  const loaded = useRef(false)

  useEffect(() => {
    const scroller = pageRef.current?.closest("#app-content")
    if (!scroller) return
    const update = () => {
      atBottom.current =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48
    }
    update()
    scroller.addEventListener("scroll", update, { passive: true })
    return () => scroller.removeEventListener("scroll", update)
  }, [pageRef])

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when items arrive
  useLayoutEffect(() => {
    // Not on the first load: opening a task starts at the top.
    if (loaded.current && (atBottom.current || forced.current)) {
      const scroller = pageRef.current?.closest("#app-content")
      scroller?.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" })
      forced.current = false
    }
    loaded.current = !loading
  }, [count, loading])

  return (follow) => {
    forced.current = follow
  }
}

const activityIcons: Record<
  Exclude<ActivityRead["kind"], "status">,
  LucideIcon
> = {
  created: PlusIcon,
  archived: ArchiveIcon,
  restored: ArchiveRestoreIcon,
  title: PencilLineIcon,
  description: FileTextIcon,
  start_date: CalendarIcon,
  due_date: CalendarIcon,
  billable: EuroIcon,
  category: TagIcon,
  estimate: HourglassIcon,
  waiting: CirclePauseIcon,
  follow_up: CalendarClockIcon,
  assignees: UsersIcon,
  blockers: OctagonMinusIcon,
  repeat: RepeatIcon,
  moved: FolderInputIcon,
}

function ActivityItem({ event }: { event: ActivityRead }) {
  const { t, i18n } = useTranslation()
  // Tasks a repeating series created by itself show the repeat icon.
  const Icon =
    event.kind === "status"
      ? null
      : event.kind === "created" && event.new_value === "repeat"
        ? RepeatIcon
        : activityIcons[event.kind]
  const status = Object.values(TaskStatus).find((s) => s === event.new_value)

  return (
    <Marker className="text-xs">
      <MarkerIcon>
        {Icon ? <Icon /> : status ? <StatusIcon status={status} /> : null}
      </MarkerIcon>
      <MarkerContent>
        {activityText(t, event, i18n.language)}
        <time
          dateTime={event.created_at}
          className="text-muted-foreground/70 ml-2"
        >
          {formatDateTime(event.created_at)}
        </time>
      </MarkerContent>
    </Marker>
  )
}
