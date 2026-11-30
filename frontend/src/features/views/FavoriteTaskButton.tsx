import { useQueryClient } from "@tanstack/react-query"
import { StarIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { TaskRead } from "@/api/generated/model"
import {
  getListFavoriteTasksQueryKey,
  useAddFavoriteTask,
  useListFavoriteTasks,
  useRemoveFavoriteTask,
} from "@/api/generated/views/views"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/** Stars or unstars a task (or subtask) for your Favoriten page; only you see it. */
export function FavoriteTaskButton({
  task,
  className,
}: {
  task: TaskRead
  className?: string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const favorites = useListFavoriteTasks()
  const add = useAddFavoriteTask()
  const remove = useRemoveFavoriteTask()
  const starred = Boolean(favorites.data?.some((f) => f.id === task.id))
  const label = starred ? t("views.task.remove") : t("views.task.add")

  async function toggle() {
    try {
      if (starred) await remove.mutateAsync({ taskId: task.id })
      else await add.mutateAsync({ taskId: task.id })
      void queryClient.invalidateQueries({
        queryKey: getListFavoriteTasksQueryKey(),
      })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            className={className}
            aria-label={label}
            aria-pressed={starred}
            disabled={add.isPending || remove.isPending}
            onClick={() => void toggle()}
          />
        }
      >
        <StarIcon className={starred ? "fill-current" : undefined} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
