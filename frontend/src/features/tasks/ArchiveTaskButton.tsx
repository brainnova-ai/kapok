import { cn } from "cn"
import { ArchiveIcon, ArchiveRestoreIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type { TaskRead } from "@/api/generated/model"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

import { showOnRowHover } from "@/lib/rowHover"

import { useTaskMutations } from "./useTaskMutations"

/** Archives a task (its subtasks with it) or restores it, with an undo in the toast.
 *  Tasks are never deleted, so their time and history stay. */
export function useArchiveTask() {
  const { t } = useTranslation()
  const { updateTask } = useTaskMutations()

  async function restore(task: TaskRead) {
    const saved = await updateTask(task.id, { archived: false })
    if (saved) toast.success(t("tasks.toast.restored", { title: saved.title }))
  }

  async function archive(task: TaskRead) {
    const saved = await updateTask(task.id, { archived: true })
    if (!saved) return
    toast.success(t("tasks.toast.archived", { title: saved.title }), {
      action: { label: t("actions.undo"), onClick: () => void restore(task) },
    })
  }

  return { archive, restore }
}

/** The archive action for a task. `header`: the task page's button (restores an archived
 *  task). `row`: a small icon in list rows, shown on hover. Both stay muted and only turn
 *  red on hover: red is for real deletes, and archiving can be undone. Archiving asks
 *  first; the toast still offers an undo. */
export function ArchiveTaskButton({
  task,
  variant,
  className,
}: {
  task: TaskRead
  variant: "header" | "row"
  className?: string
}) {
  const { t } = useTranslation()
  const { archive, restore } = useArchiveTask()
  const [confirming, setConfirming] = useState(false)
  const withSubtasks = task.subtask_count > 0
  const label = withSubtasks
    ? t("tasks.actions.archiveWithSubtasks")
    : t("tasks.actions.archive")
  // Names the task for screen readers, which may meet the icon far from its title.
  const accessibleLabel = withSubtasks
    ? t("tasks.actions.archiveTaskWithSubtasks", { title: task.title })
    : t("tasks.actions.archiveTask", { title: task.title })

  if (variant === "header" && task.archived_at !== null) {
    return (
      <Button
        variant="outline"
        size="sm"
        className={className}
        onClick={() => void restore(task)}
      >
        <ArchiveRestoreIcon data-icon="inline-start" />
        {t("tasks.actions.restore")}
      </Button>
    )
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant={variant === "header" ? "outline" : "ghost"}
              size={variant === "header" ? "icon-sm" : "icon-xs"}
              className={cn(
                "text-muted-foreground hover:text-destructive",
                variant === "row" && showOnRowHover,
                className,
              )}
              aria-label={accessibleLabel}
              onClick={() => setConfirming(true)}
            />
          }
        >
          <ArchiveIcon />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("tasks.archiveConfirm.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {withSubtasks
                ? t("tasks.archiveConfirm.descriptionWithSubtasks", {
                    title: task.title,
                  })
                : t("tasks.archiveConfirm.description", { title: task.title })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false)
                void archive(task)
              }}
            >
              <ArchiveIcon data-icon="inline-start" />
              {label}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
