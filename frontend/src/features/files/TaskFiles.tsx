import { useTranslation } from "react-i18next"

import { useListAttachments } from "@/api/generated/files/files"
import type { TaskRead } from "@/api/generated/model"

import { AttachmentsBox } from "./AttachmentsBox"

/** The files attached to a task ("Dateien" on the task page). */
export function TaskFiles({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const files = useListAttachments({ task_id: task.id })
  return (
    <AttachmentsBox
      target={{ task_id: task.id }}
      heading={t("files.heading")}
      files={files.data ?? []}
      isPending={files.isPending}
    />
  )
}
