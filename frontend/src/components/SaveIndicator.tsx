import {
  type Mutation,
  useIsMutating,
  useQueryClient,
} from "@tanstack/react-query"
import { CheckIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import {
  getReadNotificationsMutationKey,
  getUpdateNotificationMutationKey,
} from "@/api/generated/notifications/notifications"
import { Spinner } from "@/components/ui/spinner"

const SAVED_FOR_MS = 2000

// Reading notifications isn't saving anyone's work.
const QUIET: unknown[] = [
  getReadNotificationsMutationKey()[0],
  getUpdateNotificationMutationKey()[0],
]

function counts(mutation: Mutation<unknown, Error, unknown, unknown>) {
  const [key] = mutation.options.mutationKey ?? []
  return !QUIET.includes(key)
}

/** In the top bar: "Speichert …" while anything is being saved (most fields save on
 *  their own, without a button), then "Gespeichert" for a moment. A failed save shows
 *  its error as a toast instead. */
export function SaveIndicator() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const saving = useIsMutating({ predicate: counts }) > 0
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = queryClient.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || !counts(event.mutation)) return
      if (event.action.type === "success") {
        clearTimeout(timer)
        setSaved(true)
        timer = setTimeout(() => setSaved(false), SAVED_FOR_MS)
      } else if (event.action.type === "error") {
        clearTimeout(timer)
        setSaved(false)
      }
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [queryClient])

  return (
    <span
      role="status"
      className="text-muted-foreground flex items-center gap-1.5 text-xs"
    >
      {saving ? (
        <>
          <Spinner aria-hidden className="size-3.5" />
          {t("save.saving")}
        </>
      ) : saved ? (
        <>
          <CheckIcon aria-hidden className="text-primary size-3.5" />
          {t("save.saved")}
        </>
      ) : null}
    </span>
  )
}
