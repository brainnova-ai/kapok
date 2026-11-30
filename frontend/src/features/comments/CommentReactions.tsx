import { useQueryClient } from "@tanstack/react-query"
import { SmilePlusIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  useDeleteCommentReaction,
  useSetCommentReaction,
} from "@/api/generated/comments/comments"
import type {
  CommentRead,
  ReactionEmoji,
  UserRead,
} from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

import { REACTIONS, reactionGroups } from "./reactions"
import { invalidateComments } from "./useCommentMutations"

/** A message's reactions as chips ("👍 2"), and a button to react. One reaction per
 *  person: picking another replaces yours, clicking yours takes it back. */
export function CommentReactions({
  comment,
  me,
}: {
  comment: CommentRead
  me: UserRead | undefined
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const set = useSetCommentReaction()
  const remove = useDeleteCommentReaction()
  const [picking, setPicking] = useState(false)
  const mine = comment.reactions.find(
    (reaction) => reaction.user.id === me?.id,
  )?.emoji

  async function react(emoji: ReactionEmoji) {
    setPicking(false)
    try {
      if (emoji === mine) await remove.mutateAsync({ commentId: comment.id })
      else await set.mutateAsync({ commentId: comment.id, data: { emoji } })
      void invalidateComments(queryClient)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const groups = reactionGroups(comment.reactions)
  return (
    <div className="flex flex-wrap items-center gap-1 group-data-[align=end]/message:justify-end">
      {groups.map((group) => (
        <Tooltip key={group.emoji}>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-pressed={group.emoji === mine}
                aria-label={t("comments.reactions.toggle", {
                  emoji: REACTIONS[group.emoji],
                  names: group.names.join(", "),
                })}
                className={cn(
                  "bg-muted hover:bg-accent flex h-6 items-center gap-1 rounded-full border border-transparent px-2 text-sm",
                  group.emoji === mine && "border-primary bg-primary/10",
                )}
                onClick={() => void react(group.emoji)}
              />
            }
          >
            <span aria-hidden>{REACTIONS[group.emoji]}</span>
            <span className="text-muted-foreground font-mono text-xs">
              {group.names.length}
            </span>
          </TooltipTrigger>
          <TooltipContent>{group.names.join(", ")}</TooltipContent>
        </Tooltip>
      ))}
      <Popover open={picking} onOpenChange={setPicking}>
        <Hint label={t("comments.reactions.add")}>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("comments.reactions.add")}
                // Shown on hover (always on touch screens, which have none) and while
                // there are reactions to add to.
                className={cn(
                  "text-muted-foreground data-popup-open:opacity-100 focus-visible:opacity-100",
                  groups.length === 0 &&
                    "opacity-0 group-hover/message:opacity-100 [@media(hover:none)]:opacity-100",
                )}
              />
            }
          >
            <SmilePlusIcon />
          </PopoverTrigger>
        </Hint>
        <PopoverContent side="top" className="w-auto flex-row gap-1 p-1">
          {(Object.keys(REACTIONS) as ReactionEmoji[]).map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-pressed={emoji === mine}
              aria-label={REACTIONS[emoji]}
              className={cn(
                "hover:bg-accent flex size-9 items-center justify-center rounded-md text-xl transition-transform hover:scale-110",
                emoji === mine && "bg-primary/10",
              )}
              onClick={() => void react(emoji)}
            >
              {REACTIONS[emoji]}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  )
}
