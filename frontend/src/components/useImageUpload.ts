import { useRef } from "react"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import { useUploadFile } from "@/api/generated/files/files"

import type { UploadImage } from "./imageExtensions"

/** Uploads a pasted or dropped image (files/) and gives its address for the text; a
 *  failed upload shows why as a toast. Stable, so an editor created once can keep it. */
export function useImageUpload(): UploadImage {
  const upload = useUploadFile()
  const errorMessage = useApiErrorMessage()
  const latest = useRef({ upload, errorMessage })
  latest.current = { upload, errorMessage }

  const run = useRef<UploadImage>(async (file) => {
    try {
      const saved = await latest.current.upload.mutateAsync({ data: { file } })
      return saved.url
    } catch (error) {
      toast.error(latest.current.errorMessage(error))
      return null
    }
  })
  return run.current
}
