import { ArrowDownIcon, MessagesSquareIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { useStickToBottom } from "use-stick-to-bottom"

import { useListComments } from "@/api/generated/comments/comments"
import type { CommentRead, ProjectRead } from "@/api/generated/model"
import { useGetMe } from "@/api/generated/users/users"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { MessageGroup } from "@/components/ui/message"
import { Skeleton } from "@/components/ui/skeleton"
import { useReadWhileViewing } from "@/features/notifications/useNotifications"

import { CommentEditor } from "./CommentEditor"
import { CommentItem } from "./CommentItem"
import { ReplyQuote } from "./ReplyQuote"
import { useCommentAnchor } from "./useCommentAnchor"
import { useCommentMutations } from "./useCommentMutations"

/** The project's own conversation, for whatever doesn't belong to one task. */
export function ProjectChat({ project }: { project: ProjectRead }) {
  const { t } = useTranslation()
  const comments = useListComments({ project_id: project.id })
  const me = useGetMe()
  const { createComment } = useCommentMutations()
  const [replyTo, setReplyTo] = useState<CommentRead | null>(null)
  // Seeing the chat reads its notifications.
  useReadWhileViewing({ projectId: project.id })

  const linked = useCommentAnchor(comments.isSuccess)
  // Opens at the newest message and follows new ones, unless the reader has
  // scrolled up (or came via a link to one message).
  const { scrollRef, contentRef, isAtBottom, scrollToBottom } =
    useStickToBottom({ initial: linked ? false : "instant", resize: "smooth" })

  return (
    <>
      <div className="relative min-h-0 flex-1">
        <div ref={scrollRef} className="h-full overflow-y-auto">
          {/* Messages stack up from the box below, like in a messenger. */}
          <div
            ref={contentRef}
            className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-6 pt-2"
          >
            {comments.isPending ? (
              <Skeleton className="mt-auto h-16 w-full" />
            ) : comments.data?.length ? (
              <MessageGroup className="mt-auto gap-4">
                {comments.data.map((comment) => (
                  <CommentItem
                    key={comment.id}
                    comment={comment}
                    me={me.data}
                    onReply={setReplyTo}
                  />
                ))}
              </MessageGroup>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MessagesSquareIcon />
                  </EmptyMedia>
                  <EmptyTitle>{t("projectChat.empty.title")}</EmptyTitle>
                  <EmptyDescription>
                    {t("projectChat.empty.description")}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </div>
        </div>
        {!isAtBottom && (
          <Button
            variant="outline"
            size="sm"
            className="bg-background absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-sm"
            onClick={() => void scrollToBottom()}
          >
            <ArrowDownIcon data-icon="inline-start" />
            {t("comments.jumpToLatest")}
          </Button>
        )}
      </div>
      <div className="mx-auto w-full max-w-3xl px-6 pt-3 pb-6">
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
            const saved = await createComment({
              project_id: project.id,
              body_md,
              reply_to_id: replyTo?.id ?? null,
            })
            // Your own message always comes into view, even when scrolled up.
            if (saved) {
              setReplyTo(null)
              void scrollToBottom()
            }
            return saved !== undefined
          }}
        />
      </div>
    </>
  )
}
