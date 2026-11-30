import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type {
  TimeEntryCreate,
  TimeEntryRead,
  TimeEntryUpdate,
} from "@/api/generated/model"
import {
  useCreateTimeEntry,
  useGetRunningTimer,
  useStartTimer,
  useStopTimer,
  useUpdateTimeEntry,
} from "@/api/generated/time-entries/time-entries"
import { invalidateTables } from "@/api/liveUpdates"

function useRun() {
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()

  return async function run(
    save: () => Promise<TimeEntryRead>,
  ): Promise<TimeEntryRead | undefined> {
    try {
      const saved = await save()
      // Time entries, the running timer, reports and the logged minutes on tasks and projects.
      void invalidateTables(queryClient, ["time_entries"])
      return saved
    } catch (error) {
      toast.error(errorMessage(error))
      return undefined
    }
  }
}

/** The current user's running timer (null when none runs) with start and stop. */
export function useTimer() {
  const running = useGetRunningTimer()
  const start = useStartTimer()
  const stop = useStopTimer()
  const run = useRun()

  return {
    running: running.data ?? null,
    isPending: start.isPending || stop.isPending,
    startTimer: (taskId: string) =>
      run(() => start.mutateAsync({ data: { task_id: taskId } })),
    stopTimer: () => run(() => stop.mutateAsync()),
  }
}

/** Create, change and delete entries; refreshes every time query and toasts errors.
 *  Deleting archives the entry and offers an undo. */
export function useTimeEntryMutations() {
  const { t } = useTranslation()
  const create = useCreateTimeEntry()
  const update = useUpdateTimeEntry()
  const run = useRun()

  const updateEntry = (entryId: string, data: TimeEntryUpdate) =>
    run(() => update.mutateAsync({ entryId, data }))

  return {
    createEntry: (data: TimeEntryCreate) =>
      run(() => create.mutateAsync({ data })),
    updateEntry,
    /** Resolves to whether the entry was deleted. */
    deleteEntry: async (entry: TimeEntryRead): Promise<boolean> => {
      const deleted = await updateEntry(entry.id, { archived: true })
      if (deleted) {
        toast.success(t("time.toast.deleted"), {
          action: {
            label: t("actions.undo"),
            onClick: () => void updateEntry(entry.id, { archived: false }),
          },
        })
      }
      return Boolean(deleted)
    },
  }
}

/** Whole seconds since `startedAt`, ticking every second while it is set. */
export function useElapsedSeconds(startedAt: string | null): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (startedAt === null) return
    setNow(Date.now())
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [startedAt])

  return startedAt === null
    ? 0
    : Math.max(0, (now - new Date(startedAt).getTime()) / 1000)
}
