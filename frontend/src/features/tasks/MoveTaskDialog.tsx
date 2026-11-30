import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { ProjectRead, TaskRead } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { useListTasks, useMoveTask } from "@/api/generated/tasks/tasks"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { ProjectDot } from "@/features/projects/color"

import { invalidateTasks } from "./useTaskMutations"

/** Moves a task under another parent, to the top level or into another project. */
export function MoveTaskDialog({
  task,
  open,
  onOpenChange,
}: {
  task: TaskRead
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("tasks.move.title")}</DialogTitle>
          <DialogDescription>{t("tasks.move.description")}</DialogDescription>
        </DialogHeader>
        {open && (
          <MoveTaskForm task={task} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MoveTaskForm({
  task,
  onDone,
}: {
  task: TaskRead
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const errorMessage = useApiErrorMessage()
  const move = useMoveTask()
  const projects = useListProjects()
  // Customer projects only: templates can't be moved to.
  const projectItems = (projects.data ?? []).filter(
    (project) => !project.is_template,
  )
  const [project, setProject] = useState<ProjectRead | null>(
    () => projectItems.find((item) => item.id === task.project.id) ?? null,
  )
  const projectId = project?.id ?? task.project.id
  // None: a top-level task.
  const [parentId, setParentId] = useState<string | null>(
    task.parent?.id ?? null,
  )
  const candidates = useListTasks({
    project_id: projectId,
    top_level_only: true,
  })
  const parentItems = (candidates.data ?? []).filter(
    (candidate) => candidate.id !== task.id,
  )
  const chosenParent = parentItems.find((item) => item.id === parentId) ?? null
  // Only a task without subtasks or a repeat rule can become a subtask.
  const keepsTopLevel =
    task.subtask_count > 0 ? "hasSubtasks" : task.repeat ? "repeats" : null
  const otherProject = projectId !== task.project.id
  // By id, not by the loaded item: while the list loads, the choice must not get lost.
  const unchanged = !otherProject && parentId === (task.parent?.id ?? null)

  const submit = async () => {
    try {
      const moved = await move.mutateAsync({
        taskId: task.id,
        data: { project_id: projectId, parent_id: parentId },
      })
      // To the new key first: the old one is gone, and reloading it would only fail.
      if (moved.key !== task.key) {
        await navigate({
          to: "/tasks/$taskKey",
          params: { taskKey: moved.key },
          replace: true,
        })
      }
      void invalidateTasks(queryClient)
      toast.success(t("tasks.move.moved", { key: moved.key }))
      onDone()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="move-task-project">
            {t("tasks.move.project")}
          </FieldLabel>
          <Combobox
            items={projectItems}
            value={project}
            onValueChange={(next: ProjectRead | null) => {
              if (!next) return
              setProject(next)
              // Another project's tasks: the parent is picked anew.
              setParentId(null)
            }}
            itemToStringLabel={(item: ProjectRead) => item.name}
            isItemEqualToValue={(a: ProjectRead, b: ProjectRead) =>
              a.id === b.id
            }
          >
            <ComboboxInput
              id="move-task-project"
              placeholder={t("tasks.move.projectPlaceholder")}
            />
            <ComboboxContent>
              <ComboboxEmpty>{t("tasks.move.noProjects")}</ComboboxEmpty>
              <ComboboxList>
                {(item: ProjectRead) => (
                  <ComboboxItem key={item.id} value={item}>
                    <ProjectDot color={item.color} className="size-1.5" />
                    <span className="truncate">{item.name}</span>
                    {item.customer && (
                      <span className="text-muted-foreground ml-auto shrink-0 text-xs">
                        {item.customer.name}
                      </span>
                    )}
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        </Field>
        <Field>
          <FieldLabel htmlFor="move-task-parent">
            {t("tasks.move.parent")}
          </FieldLabel>
          <Combobox
            items={parentItems}
            value={chosenParent}
            onValueChange={(next: TaskRead | null) =>
              setParentId(next?.id ?? null)
            }
            itemToStringLabel={(item: TaskRead) => `${item.key} ${item.title}`}
            isItemEqualToValue={(a: TaskRead, b: TaskRead) => a.id === b.id}
          >
            <ComboboxInput
              id="move-task-parent"
              placeholder={t("tasks.move.topLevel")}
              disabled={keepsTopLevel !== null}
              showClear
            />
            <ComboboxContent>
              <ComboboxEmpty>{t("tasks.move.noParents")}</ComboboxEmpty>
              <ComboboxList>
                {(item: TaskRead) => (
                  <ComboboxItem key={item.id} value={item}>
                    <span className="text-muted-foreground shrink-0 font-mono text-xs">
                      {item.key}
                    </span>
                    <span className="truncate">{item.title}</span>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          {keepsTopLevel === "hasSubtasks" && (
            <FieldDescription>{t("tasks.move.hasSubtasks")}</FieldDescription>
          )}
          {keepsTopLevel === "repeats" && (
            <FieldDescription>{t("tasks.move.repeats")}</FieldDescription>
          )}
        </Field>
        {otherProject && (
          <Alert>
            <AlertDescription>{t("tasks.move.otherProject")}</AlertDescription>
          </Alert>
        )}
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <Button type="submit" disabled={unchanged || move.isPending}>
          {t("tasks.move.action")}
        </Button>
      </DialogFooter>
    </form>
  )
}
