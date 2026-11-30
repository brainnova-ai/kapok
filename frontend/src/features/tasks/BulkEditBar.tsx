import { useIsMutating, useQueryClient } from "@tanstack/react-query"
import {
  CalendarX2Icon,
  ChevronDownIcon,
  CircleDollarSignIcon,
  TagIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import { useListCategories } from "@/api/generated/categories/categories"
import { type TaskRead, TaskStatus } from "@/api/generated/model"
import {
  getUpdateTaskMutationKey,
  getUpdateTasksMutationKey,
  useUpdateTasks,
} from "@/api/generated/tasks/tasks"
import { useListUsers } from "@/api/generated/users/users"
import { updateTasksBodyTaskIdsMax } from "@/api/generated/zod/tasks/tasks.zod"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { isDoneMoment, markDoneNow, unmarkDone } from "@/features/mascot/done"
import { useTaskDone } from "@/features/mascot/useTaskDone"

import { type BulkChange, canUndo, undoRequests } from "./bulk"
import { DatePicker } from "./DatePicker"
import type { TaskSelection } from "./selection"
import { StatusIcon, statuses, statusLabel } from "./status"
import { invalidateTasks } from "./useTaskMutations"

/** Shown while tasks are selected: one change for all of them, with an undo in the toast.
 *  The selection stays, so several changes in a row are quick. */
export function BulkEditBar({ selection }: { selection: TaskSelection }) {
  // Its own component, so the lists don't load users while nothing is selected.
  if (selection.selected.length === 0) return null
  return <SelectedBar selection={selection} />
}

function SelectedBar({ selection }: { selection: TaskSelection }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const updateTasks = useUpdateTasks()
  const users = useListUsers()
  const categories = useListCategories()
  const taskDone = useTaskDone()
  const { selected } = selection
  // Any change in flight, also an undo from a toast (it can outlive the bar), blocks the
  // next one: overlapping changes would make the undo snapshots wrong.
  const busy =
    useIsMutating({ mutationKey: getUpdateTasksMutationKey() }) +
      useIsMutating({ mutationKey: getUpdateTaskMutationKey() }) >
    0
  // The endpoint takes up to this many and fails as a whole.
  const tooMany = selected.length > updateTasksBodyTaskIdsMax
  const disabled = busy || tooMany

  // Everyone assigned to at least one of the selected tasks (for "remove").
  const assigned = new Map(
    selected.flatMap((task) => task.assignees).map((user) => [user.id, user]),
  )

  async function undo(before: TaskRead[], change: BulkChange) {
    try {
      // They touch different tasks or fields.
      await Promise.all(
        undoRequests(before, change).map((data) =>
          updateTasks.mutateAsync({ data }),
        ),
      )
    } finally {
      void invalidateTasks(queryClient)
    }
  }

  async function apply(change: BulkChange) {
    const before = selected
    // One task marked Done is a single "erledigt" moment, as from the list.
    const only =
      before.length === 1 &&
      change.status === TaskStatus.done &&
      before[0] &&
      isDoneMoment(before[0].status, TaskStatus.done)
        ? before[0]
        : undefined
    if (only) markDoneNow(only.id)
    const showDone = only ? taskDone(only) : undefined
    try {
      await updateTasks.mutateAsync({
        data: { task_ids: before.map((task) => task.id), ...change },
      })
      void invalidateTasks(queryClient)
      if (showDone) {
        void showDone(() =>
          undo(before, change).catch((error: unknown) =>
            toast.error(errorMessage(error)),
          ),
        )
        return
      }
      toast.success(t("tasks.bulk.changed", { count: before.length }), {
        // Former teammates can't be assigned again, so removing one can't be undone.
        action: canUndo(
          change,
          new Set((users.data ?? []).map((user) => user.id)),
        )
          ? {
              label: t("actions.undo"),
              onClick: () =>
                void undo(before, change).catch((error: unknown) =>
                  toast.error(errorMessage(error)),
                ),
            }
          : undefined,
      })
    } catch (error) {
      if (only) unmarkDone(only.id)
      toast.error(errorMessage(error))
    }
  }

  const menuButton = <Button variant="outline" size="sm" disabled={disabled} />

  return (
    <div
      role="toolbar"
      aria-label={t("tasks.bulk.label")}
      className="bg-popover text-popover-foreground fixed inset-x-0 bottom-4 z-30 mx-auto flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 rounded-lg border p-2 shadow-lg"
    >
      <span className="px-2 text-sm font-medium">
        {t("tasks.bulk.selected", { count: selected.length })}
      </span>
      {tooMany && (
        <span className="text-destructive text-sm">
          {t("tasks.bulk.limit", { max: updateTasksBodyTaskIdsMax })}
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger render={menuButton}>
          {t("tasks.fields.status")}
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top">
          {statuses.map((status) => (
            <DropdownMenuItem
              key={status}
              onClick={() => void apply({ status })}
            >
              <StatusIcon status={status} />
              {statusLabel(t, status)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={menuButton}>
          <UsersIcon data-icon="inline-start" />
          {t("tasks.fields.assignees")}
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top">
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              {t("tasks.bulk.addPerson")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {(users.data ?? []).map((user) => (
                <DropdownMenuItem
                  key={user.id}
                  onClick={() => void apply({ add_assignee_ids: [user.id] })}
                >
                  {user.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={assigned.size === 0}>
              {t("tasks.bulk.removePerson")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {[...assigned.values()].map((user) => (
                <DropdownMenuItem
                  key={user.id}
                  onClick={() => void apply({ remove_assignee_ids: [user.id] })}
                >
                  {user.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
      <DatePicker
        label={t("tasks.fields.due")}
        emptyLabel={t("tasks.fields.due")}
        disabled={disabled}
        value={null}
        onChange={(due_date) => {
          if (due_date) void apply({ due_date })
        }}
      />
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => void apply({ due_date: null })}
      >
        <CalendarX2Icon data-icon="inline-start" />
        {t("tasks.bulk.clearDue")}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={menuButton}>
          <CircleDollarSignIcon data-icon="inline-start" />
          {t("tasks.fields.billable")}
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top">
          <DropdownMenuItem onClick={() => void apply({ billable: true })}>
            {t("tasks.billable.yes")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void apply({ billable: false })}>
            {t("tasks.billable.no")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void apply({ billable: null })}>
            {t("tasks.bulk.billableInherit")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {(categories.data?.length ?? 0) > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger render={menuButton}>
            <TagIcon data-icon="inline-start" />
            {t("tasks.fields.category")}
            <ChevronDownIcon data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top">
            {(categories.data ?? []).map((category) => (
              <DropdownMenuItem
                key={category.id}
                onClick={() => void apply({ category_id: category.id })}
              >
                {category.name}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onClick={() => void apply({ category_id: null })}>
              {t("categories.none")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Hint label={t("tasks.bulk.clear")}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("tasks.bulk.clear")}
          onClick={selection.clear}
        >
          <XIcon />
        </Button>
      </Hint>
    </div>
  )
}
