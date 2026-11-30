import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

import { useApiErrorMessage } from "@/api/errors"
import type { TaskRef } from "@/api/generated/model"
import { useCreateTasksFromTemplate } from "@/api/generated/tasks/tasks"
import { Button } from "@/components/ui/button"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { DatePicker } from "@/features/tasks/DatePicker"
import { invalidateTasks } from "@/features/tasks/useTaskMutations"
import { TaskPicker } from "@/features/time/TaskPicker"

import { TemplateSelect } from "./TemplateSelect"

type Scope = "template" | "task"

interface TaskFromTemplateValues {
  /** All of a template's tasks, or one of them. */
  scope: Scope
  templateId: string
  task: TaskRef | null
  /** Empty: the copies have no dates. */
  startDate: string
}

/** Copies a template's tasks (all, or one) with their subtasks into a project, dates
 *  moved to a chosen start. */
export function TaskFromTemplateDialog({
  open,
  onOpenChange,
  projectId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("templates.taskFromTemplate.title")}</DialogTitle>
          <DialogDescription>
            {t("templates.taskFromTemplate.description")}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <TaskFromTemplateForm
            projectId={projectId}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function TaskFromTemplateForm({
  projectId,
  onDone,
}: {
  projectId: string
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const errorMessage = useApiErrorMessage()
  const create = useCreateTasksFromTemplate()

  const form = useForm({
    defaultValues: {
      scope: "template",
      templateId: "",
      task: null,
      startDate: "",
    } as TaskFromTemplateValues,
    validators: {
      onSubmit: z
        .object({
          scope: z.enum(["template", "task"]),
          templateId: z.string(),
          task: z.custom<TaskRef | null>(),
          startDate: z.string(),
        })
        .refine(
          (values) => values.scope !== "template" || values.templateId !== "",
          {
            path: ["templateId"],
            message: t("templates.fromTemplate.required"),
          },
        )
        .refine((values) => values.scope !== "task" || values.task !== null, {
          path: ["task"],
          message: t("templates.taskFromTemplate.required"),
        }),
    },
    onSubmit: async ({ value }) => {
      try {
        const copies = await create.mutateAsync({
          data: {
            project_id: projectId,
            ...(value.scope === "template"
              ? { template_id: value.templateId }
              : { template_task_id: value.task?.id }),
            start_date: value.startDate || null,
          },
        })
        void invalidateTasks(queryClient)
        const [first] = copies
        if (copies.length === 1 && first) {
          toast.success(
            t("templates.taskFromTemplate.created", { title: first.title }),
            {
              action: {
                label: t("templates.taskFromTemplate.open"),
                onClick: () =>
                  void navigate({
                    to: "/tasks/$taskKey",
                    params: { taskKey: first.key },
                  }),
              },
            },
          )
        } else {
          toast.success(
            t("templates.taskFromTemplate.createdMany", {
              count: copies.length,
            }),
          )
        }
        onDone()
      } catch (error) {
        toast.error(errorMessage(error))
      }
    },
  })

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <FieldGroup>
        <form.Field name="scope">
          {(field) => (
            <ToggleGroup
              variant="outline"
              size="sm"
              className="self-start"
              aria-label={t("templates.taskFromTemplate.scope")}
              value={[field.state.value]}
              onValueChange={(value) => {
                const next = value[0]
                if (next === "template" || next === "task") {
                  field.handleChange(next)
                }
              }}
            >
              <ToggleGroupItem value="template">
                {t("templates.taskFromTemplate.wholeTemplate")}
              </ToggleGroupItem>
              <ToggleGroupItem value="task">
                {t("templates.taskFromTemplate.oneTask")}
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.scope}>
          {(scope) =>
            scope === "template" ? (
              <form.Field name="templateId">
                {(field) => {
                  const isInvalid =
                    field.state.meta.isTouched && !field.state.meta.isValid
                  return (
                    <Field data-invalid={isInvalid}>
                      <FieldLabel htmlFor="task-from-template-template">
                        {t("templates.fromTemplate.template")}
                      </FieldLabel>
                      <TemplateSelect
                        id="task-from-template-template"
                        value={field.state.value}
                        invalid={isInvalid}
                        onValueChange={field.handleChange}
                      />
                      <FieldDescription>
                        {t("templates.taskFromTemplate.wholeDescription")}
                      </FieldDescription>
                      {isInvalid && (
                        <FieldError errors={field.state.meta.errors} />
                      )}
                    </Field>
                  )
                }}
              </form.Field>
            ) : (
              <form.Field name="task">
                {(field) => {
                  const isInvalid =
                    field.state.meta.isTouched && !field.state.meta.isValid
                  return (
                    <Field data-invalid={isInvalid}>
                      <FieldLabel htmlFor="task-from-template">
                        {t("templates.taskFromTemplate.task")}
                      </FieldLabel>
                      <TaskPicker
                        id="task-from-template"
                        value={field.state.value}
                        onChange={field.handleChange}
                        params={{ templates: true, top_level_only: true }}
                        placeholder={t(
                          "templates.taskFromTemplate.placeholder",
                        )}
                        aria-invalid={isInvalid}
                      />
                      {isInvalid && (
                        <FieldError errors={field.state.meta.errors} />
                      )}
                    </Field>
                  )
                }}
              </form.Field>
            )
          }
        </form.Subscribe>
        <form.Field name="startDate">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="task-from-template-start">
                {t("templates.start")}
              </FieldLabel>
              <DatePicker
                id="task-from-template-start"
                label={t("templates.start")}
                value={field.state.value || null}
                onChange={(value) => field.handleChange(value ?? "")}
              />
              <FieldDescription>
                {t("templates.startDescription")}
              </FieldDescription>
            </Field>
          )}
        </form.Field>
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {t("actions.create")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
