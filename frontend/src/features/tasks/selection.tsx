import { useNavigate } from "@tanstack/react-router"
import { useId, useState } from "react"
import { useTranslation } from "react-i18next"

import type { TaskRead } from "@/api/generated/model"
import { Checkbox } from "@/components/ui/checkbox"
import { focusedTaskRow, useShortcuts } from "@/lib/shortcuts"

/** Which of the shown tasks are selected for bulk edit, with the list keys: x selects the
 *  focused row, Enter opens it, Escape clears the selection. `shown` is the rows actually on
 *  screen: a task that leaves them (a filter, a collapsed group, someone else's change) drops
 *  out of the selection and isn't selected when it comes back. */
export function useTaskSelection(shown: TaskRead[]) {
  const navigate = useNavigate()
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  const selected = shown.filter((task) => ids.has(task.id))
  // Adjusted while rendering, like the other state that follows the data.
  const shownIds = new Set(shown.map((task) => task.id))
  if ([...ids].some((id) => !shownIds.has(id))) {
    setIds(new Set([...ids].filter((id) => shownIds.has(id))))
  }

  function set(taskIds: string[], on: boolean) {
    setIds((current) => {
      const next = new Set(current)
      for (const id of taskIds) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }
  const clear = () => setIds(new Set())

  useShortcuts({
    x: (event) => {
      const id = focusedTaskRow(event)?.dataset.taskId
      if (!id) return false
      set([id], !ids.has(id))
    },
    // biome-ignore lint/correctness/noComponentHookFactories: a key name, not a component
    Enter: (event) => {
      const key = focusedTaskRow(event)?.dataset.taskKey
      if (!key) return false
      void navigate({ to: "/tasks/$taskKey", params: { taskKey: key } })
    },
    // biome-ignore lint/correctness/noComponentHookFactories: a key name, not a component
    Escape: () => {
      if (selected.length === 0) return false
      clear()
    },
  })

  return {
    selected,
    isSelected: (id: string) => ids.has(id),
    set,
    clear,
  }
}

export type TaskSelection = ReturnType<typeof useTaskSelection>

/** The props that make a table row a task row for the list keys (j/k, x, Enter). */
export function taskRowProps(task: TaskRead, selection: TaskSelection) {
  return {
    "data-task-row": "",
    "data-task-id": task.id,
    "data-task-key": task.key,
    "data-state": selection.isSelected(task.id) ? "selected" : undefined,
    tabIndex: -1,
    className:
      "outline-none focus-visible:bg-muted/50 focus-visible:shadow-[inset_2px_0_0_var(--ring)]",
  }
}

/** A row's checkbox. */
export function SelectTaskCheckbox({
  task,
  selection,
}: {
  task: TaskRead
  selection: TaskSelection
}) {
  const { t } = useTranslation()
  return (
    <Checkbox
      // Its own id, so no two checkboxes ever share one (Base UI otherwise takes the id of
      // a surrounding field scope for its hidden input).
      id={`select-task-${task.id}`}
      checked={selection.isSelected(task.id)}
      onCheckedChange={(checked) => selection.set([task.id], checked)}
      aria-label={t("tasks.bulk.selectTask", { title: task.title })}
    />
  )
}

/** The header's checkbox: selects or clears all `tasks` of a table (a group). */
export function SelectAllCheckbox({
  tasks,
  selection,
  label,
}: {
  tasks: TaskRead[]
  selection: TaskSelection
  label: string
}) {
  const id = useId()
  const count = tasks.filter((task) => selection.isSelected(task.id)).length
  return (
    <Checkbox
      id={id}
      checked={count > 0 && count === tasks.length}
      indeterminate={count > 0 && count < tasks.length}
      onCheckedChange={(checked) =>
        selection.set(
          tasks.map((task) => task.id),
          checked,
        )
      }
      aria-label={label}
    />
  )
}
