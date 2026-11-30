import { useQueryClient } from "@tanstack/react-query"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { type TaskRead, TaskStatus } from "@/api/generated/model"
import { getListTasksQueryOptions } from "@/api/generated/tasks/tasks"
import { openStatuses, statusLabel } from "@/features/tasks/status"

import {
  DONE_TOAST_MS,
  type DoneSummary,
  doneSummary,
  hideDoneDrop,
  showDoneDrop,
} from "./done"
import { useMascot } from "./preference"
import { Sloth } from "./Sloth"

/** The toast's second line: how much is left in the project, or that "In Arbeit" emptied. */
export function doneSubline(
  t: TFunction,
  summary: DoneSummary,
  project: string,
): string {
  if (summary.groupEmptied)
    return t("mascot.done.groupEmptied", {
      status: statusLabel(t, TaskStatus.in_progress),
    })
  if (summary.openLeft === 0) return t("mascot.done.noneLeft", { project })
  return t("mascot.done.openLeft", { count: summary.openLeft, project })
}

/** For a single task the user marks Done here: call it as saving starts, with the task as
 *  it was. It looks up the project's open tasks alongside the save (the task itself is
 *  skipped, so it doesn't matter whether that sees the change), and returns what to call
 *  once the save worked: a toast with "Rückgängig" and, when Fauli shows up for
 *  successes, his face in it and the drop on the vine (DoneDrop). `undo` puts the
 *  previous status back. The toast is the accessible status; the drop is decoration. */
export function useTaskDone() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { showSuccess } = useMascot()

  return function taskDone(before: TaskRead) {
    const summary = queryClient
      .fetchQuery(
        getListTasksQueryOptions({
          project_id: before.project.id,
          status: openStatuses,
        }),
      )
      .then(
        (open): DoneSummary | undefined => doneSummary(before, open),
        // Only the subline is missing then.
        () => undefined,
      )
    return async (undo: () => Promise<unknown>) =>
      showDone(before, await summary, undo)
  }

  function showDone(
    before: TaskRead,
    summary: DoneSummary | undefined,
    undo: () => Promise<unknown>,
  ) {
    const dropId = showSuccess
      ? showDoneDrop(summary?.groupEmptied ?? false)
      : undefined
    toast.success(t("mascot.done.toast", { title: before.title }), {
      id: `task-done-${before.id}`,
      description: summary
        ? doneSubline(t, summary, before.project.name)
        : undefined,
      duration: DONE_TOAST_MS,
      ...(showSuccess && {
        icon: <Sloth pose="face" scale={3} decorative />,
        // Sonner sizes the icon slot for 16px icons.
        classNames: { icon: "size-auto! ml-0! mr-1!" },
      }),
      action: {
        label: t("actions.undo"),
        onClick: () => {
          if (dropId !== undefined) hideDoneDrop(dropId)
          void undo()
        },
      },
    })
  }
}
