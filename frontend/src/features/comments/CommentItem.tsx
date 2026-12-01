import {
  ChevronDownIcon,
  PencilIcon,
  ReplyIcon,
  Trash2Icon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import type { CommentRead, UserRead } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Message,
  MessageAvatar,
  MessageContent,
  MessageHeader,
} from "@/components/ui/message"
import { UserAvatar } from "@/features/tasks/Assignees"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { formatDateTime } from "@/lib/format"

import { CommentBody } from "./CommentBody"
import { CommentEditor } from "./CommentEditor"
import { CommentReactions } from "./CommentReactions"
import { ReplyQuote } from "./ReplyQuote"
import { commentAnchor } from "./useCommentAnchor"
import { useCommentMutations } from "./useCommentMutations"

/** One comment: your own on the right, others' on the left with avatar and name, below
 *  the message it answers. Anyone can reply to it; the author can edit it in place; the
 *  author and admins can delete it. */
export function CommentItem({
  comment,
  me,
  onReply,
}: {
  comment: CommentRead
  me: UserRead | undefined
  onReply: (comment: CommentRead) => void
}) {
  const { t } = useTranslation()
  const { editComment, deleteComment } = useCommentMutations()
  const [editing, setEditing] = useState(false)
  const own = comment.author.id === me?.id
  const { isAdmin } = useIsAdmin()
  const canDelete = own || isAdmin

  if (editing) {
    return (
      <CommentEditor
        initialValue={comment.body_md}
        placeholder={t("comments.placeholder")}
        submitLabel={t("actions.save")}
        autoFocus
        onCancel={() => setEditing(false)}
        onSubmit={async (body_md) => {
          const saved =
            body_md === comment.body_md ||
            (await editComment(comment.id, body_md)) !== undefined
          if (saved) setEditing(false)
          return saved
        }}
      />
    )
  }

  return (
    <Message id={commentAnchor(comment.id)} align={own ? "end" : "start"}>
      {!own && (
        <MessageAvatar className="self-start">
          <UserAvatar user={comment.author} className="size-8" />
        </MessageAvatar>
      )}
      <MessageContent className="gap-1">
        {/* Own comments: reversed, so the timestamp ends flush with the bubble. */}
        <MessageHeader className="gap-2 group-data-[align=end]/message:flex-row-reverse group-data-[align=end]/message:pr-0">
          {!own && (
            <span className="text-foreground">{comment.author.name}</span>
          )}
          <time dateTime={comment.created_at} className="font-normal">
            {formatDateTime(comment.created_at)}
          </time>
          {comment.edited_at !== null && (
            <Hint label={formatDateTime(comment.edited_at)}>
              <span className="font-normal">{t("comments.edited")}</span>
            </Hint>
          )}
        </MessageHeader>
        <Bubble variant={own ? "tinted" : "muted"}>
          {/* The menu sits in the bubble's corner (shown on hover), as in messengers;
              the padding keeps short texts clear of it. */}
          <BubbleContent className="relative pr-7">
            {comment.reply_to !== null && (
              <ReplyQuote quote={comment.reply_to} className="mb-1.5" />
            )}
            <CommentBody markdown={comment.body_md} />
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("comments.actions")}
                    className="absolute top-1 right-1 size-6 rounded-full bg-inherit text-foreground/70 [&_svg]:size-4 opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 [@media(hover:none)]:opacity-100"
                  />
                }
              >
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                // "Reply" and "Edit" put the focus in an editor; don't hand it back here.
                finalFocus={false}
              >
                <DropdownMenuItem onClick={() => onReply(comment)}>
                  <ReplyIcon />
                  {t("comments.reply")}
                </DropdownMenuItem>
                {own && (
                  <DropdownMenuItem onClick={() => setEditing(true)}>
                    <PencilIcon />
                    {t("actions.edit")}
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => void deleteComment(comment)}
                  >
                    <Trash2Icon />
                    {t("actions.delete")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </BubbleContent>
        </Bubble>
        <CommentReactions comment={comment} me={me} />
      </MessageContent>
    </Message>
  )
}
