import { cn } from "cn"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { CommentQuote } from "@/api/generated/model"
import { Button } from "@/components/ui/button"

import { quoteText } from "./reply"
import { commentAnchor } from "./useCommentAnchor"

/** The message a reply answers, in its own muted frame (as in messengers): above the
 *  reply in its bubble, where a click goes to the message, or above the box while
 *  writing, where the cross drops it. */
export function ReplyQuote({
  quote,
  onCancel,
  className,
}: {
  quote: CommentQuote
  onCancel?: () => void
  className?: string
}) {
  const { t } = useTranslation()
  const deleted = quote.archived_at !== null
  const content = (
    <>
      <span className="text-foreground/80 block font-medium">
        {onCancel
          ? t("comments.replyingTo", { name: quote.author.name })
          : quote.author.name}
      </span>
      <span className={cn("line-clamp-2", deleted && "italic")}>
        {deleted ? t("comments.quoteDeleted") : quoteText(quote.body_md)}
      </span>
    </>
  )
  const frame =
    "text-muted-foreground border-primary bg-background/60 min-w-0 rounded-md border-l-2 px-2 py-1 text-left text-xs"

  if (onCancel) {
    return (
      <div className={cn(frame, "flex w-full items-start gap-2", className)}>
        <div className="min-w-0 flex-1">{content}</div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t("comments.cancelReply")}
          onClick={onCancel}
        >
          <XIcon />
        </Button>
      </div>
    )
  }

  if (deleted) {
    return <div className={cn(frame, "block", className)}>{content}</div>
  }
  return (
    <a
      href={`#${commentAnchor(quote.id)}`}
      aria-label={t("comments.showQuoted", { name: quote.author.name })}
      className={cn(frame, "hover:bg-background block", className)}
      onClick={(event) => {
        // Scrolls within the page without changing the URL's hash.
        const target = document.getElementById(commentAnchor(quote.id))
        if (!target) return
        event.preventDefault()
        target.scrollIntoView({ block: "center", behavior: "smooth" })
      }}
    >
      {content}
    </a>
  )
}
