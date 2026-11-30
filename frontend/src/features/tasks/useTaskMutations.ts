import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type {
  TaskCreate,
  TaskRead,
  TaskStatus,
  TaskUpdate,
} from "@/api/generated/model"
import { useCreateTask, useUpdateTask } from "@/api/generated/tasks/tasks"
import { isDoneMoment, markDoneNow, unmarkDone } from "@/features/mascot/done"
import { useTaskDone } from "@/features/mascot/useTaskDone"

/** A task change can show up in any task query (lists, by key, by id, subtask counts). */
export function invalidateTasks(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => {
      const [first] = query.queryKey
      return (
        typeof first === "string" &&
        ["/api/tasks", "/api/projects", "/api/reports"].some((prefix) =>
          first.startsWith(prefix),
        )
      )
    },
  })
}

/** Create and update tasks; refreshes every task query and toasts errors.
 *  Each returns the saved task, or undefined when saving failed. `setStatus` is for a
 *  status the user picked for one task: marking it Done shows the "erledigt" toast with
 *  an undo (and Fauli, see `useTaskDone`). */
export function useTaskMutations() {
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateTask()
  const update = useUpdateTask()
  const taskDone = useTaskDone()

  async function run(
    save: () => Promise<TaskRead>,
  ): Promise<TaskRead | undefined> {
    try {
      const saved = await save()
      void invalidateTasks(queryClient)
      return saved
    } catch (error) {
      toast.error(errorMessage(error))
      return undefined
    }
  }

  const updateTask = (taskId: string, data: TaskUpdate) =>
    run(() => update.mutateAsync({ taskId, data }))

  async function setStatus(
    task: TaskRead,
    status: TaskStatus,
    extra?: Omit<TaskUpdate, "status">,
  ): Promise<TaskRead | undefined> {
    const done = isDoneMoment(task.status, status)
    // Before saving: the done icon appears as soon as the refreshed task arrives.
    if (done) markDoneNow(task.id)
    const showDone = done ? taskDone(task) : undefined
    const saved = await updateTask(task.id, { ...extra, status })
    if (!saved && done) unmarkDone(task.id)
    if (saved && showDone) {
      // Puts back what this change set: the status and, after a board drag, the place.
      const restore: TaskUpdate = {
        status: task.status,
        ...(extra?.position !== undefined && { position: task.position }),
      }
      void showDone(() => updateTask(task.id, restore))
    }
    return saved
  }

  return {
    createTask: (data: TaskCreate) => run(() => create.mutateAsync({ data })),
    updateTask,
    setStatus,
  }
}
