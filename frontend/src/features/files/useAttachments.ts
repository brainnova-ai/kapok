import { useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  getListAttachmentsQueryKey,
  useUpdateFile,
  useUploadFile,
} from "@/api/generated/files/files"
import type { AttachmentRead } from "@/api/generated/model"

/** Where attached files go: a task, or the project itself. */
export type AttachTarget = { task_id: string } | { project_id: string }

/** Attaching files to a task or project, and archiving them with an undo in the toast.
 *  A failed upload or change says why in a toast. */
export function useAttachmentActions() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const upload = useUploadFile()
  const update = useUpdateFile()

  // The task's and the project's lists.
  const refresh = () =>
    void queryClient.invalidateQueries({
      queryKey: getListAttachmentsQueryKey(),
    })

  /** Uploads the files one after the other; a refused one doesn't stop the rest. */
  async function attach(target: AttachTarget, files: File[]) {
    for (const file of files) {
      try {
        await upload.mutateAsync({ data: { file, ...target } })
        refresh()
      } catch (error) {
        toast.error(`${file.name}: ${errorMessage(error)}`)
      }
    }
  }

  async function setArchived(file: AttachmentRead, archived: boolean) {
    try {
      await update.mutateAsync({ fileId: file.id, data: { archived } })
      refresh()
      return true
    } catch (error) {
      toast.error(errorMessage(error))
      return false
    }
  }

  async function archive(file: AttachmentRead) {
    if (!(await setArchived(file, true))) return
    toast.success(t("files.toast.archived", { name: file.name }), {
      action: {
        label: t("actions.undo"),
        onClick: () => void setArchived(file, false),
      },
    })
  }

  return { attach, archive }
}
