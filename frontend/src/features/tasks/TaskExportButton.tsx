import { useQueryClient } from "@tanstack/react-query"
import { DownloadIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import type { TaskRead } from "@/api/generated/model"
import { useGetProject } from "@/api/generated/projects/projects"
import { getListTimeEntriesQueryOptions } from "@/api/generated/time-entries/time-entries"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ExportDialog } from "@/features/reports/ExportDialog"

/** Exports the time on a task and its subtasks, as CSV or as the hours report (PDF). */
export function TaskExportButton({
  task,
  className,
}: {
  task: TaskRead
  className?: string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const project = useGetProject(task.project.id)
  const [open, setOpen] = useState(false)
  const label = t("reports.exportDialog.title")

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="icon-sm"
              className={className}
              aria-label={label}
              onClick={() => setOpen(true)}
            />
          }
        >
          <DownloadIcon />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <ExportDialog
        open={open}
        onOpenChange={setOpen}
        description={t("reports.exportDialog.taskDescription", {
          key: task.key,
        })}
        source={{
          customerName: project.data?.customer?.name ?? null,
          task: { key: task.key, title: task.title },
          load: ({ from, to }) =>
            queryClient.fetchQuery(
              getListTimeEntriesQueryOptions({
                task_id: task.id,
                with_subtasks: true,
                include_running: false,
                date_from: from ?? undefined,
                date_to: to ?? undefined,
              }),
            ),
        }}
      />
    </>
  )
}
