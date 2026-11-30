import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  useCreateComment,
  useUpdateComment,
} from "@/api/generated/comments/comments"
import type {
  CommentCreate,
  CommentRead,
  CommentUpdate,
} from "@/api/generated/model"

/** A comment change shows up in comment lists and in mentions. */
export function invalidateComments(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => {
      const [first] = query.queryKey
      return (
        typeof first === "string" &&
        (first.startsWith("/api/comments") ||
          first.startsWith("/api/notifications"))
      )
    },
  })
}

/** Create, edit and delete comments; refreshes the lists and toasts errors.
 *  Each returns the saved comment, or undefined when saving failed. */
export function useCommentMutations() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateComment()
  const update = useUpdateComment()

  async function run(
    save: () => Promise<CommentRead>,
  ): Promise<CommentRead | undefined> {
    try {
      const saved = await save()
      await invalidateComments(queryClient)
      return saved
    } catch (error) {
      toast.error(errorMessage(error))
      return undefined
    }
  }

  const updateComment = (commentId: string, data: CommentUpdate) =>
    run(() => update.mutateAsync({ commentId, data }))

  return {
    createComment: (data: CommentCreate) =>
      run(() => create.mutateAsync({ data })),
    editComment: (commentId: string, body_md: string) =>
      updateComment(commentId, { body_md }),
    deleteComment: async (comment: CommentRead) => {
      const deleted = await updateComment(comment.id, { archived: true })
      if (deleted) {
        toast.success(t("comments.toast.deleted"), {
          action: {
            label: t("actions.undo"),
            onClick: () => void updateComment(comment.id, { archived: false }),
          },
        })
      }
    },
  }
}
