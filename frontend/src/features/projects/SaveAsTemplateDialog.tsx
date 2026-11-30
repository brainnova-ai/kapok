import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

import { useApiErrorMessage } from "@/api/errors"
import type { ProjectRead, TaskRead } from "@/api/generated/model"
import { useSaveProjectAsTemplate } from "@/api/generated/projects/projects"
import { useSaveTaskAsTemplate } from "@/api/generated/tasks/tasks"
import { saveProjectAsTemplateBodyNameMax as NAME_MAX } from "@/api/generated/zod/projects/projects.zod"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { invalidateTasks } from "@/features/tasks/useTaskMutations"

import { showNameTaken } from "./nameTaken"
import { TemplateSelect } from "./TemplateSelect"

type Target = "existing" | "new"

interface SaveAsTemplateValues {
  /** A task goes into an existing template or a new one; a project always makes a new one. */
  target: Target
  templateId: string
  name: string
}

/** Saves a project (as a new template) or a task (into a template) as a template: copies
 *  of the tasks and subtasks with their dates; the original stays as it is. */
export function SaveAsTemplateDialog({
  open,
  onOpenChange,
  source,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  source: { project: ProjectRead } | { task: TaskRead }
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("templates.saveAs.title")}</DialogTitle>
          <DialogDescription>
            {"project" in source
              ? t("templates.saveAs.projectDescription")
              : t("templates.saveAs.taskDescription")}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <SaveAsTemplateForm
            source={source}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SaveAsTemplateForm({
  source,
  onDone,
}: {
  source: { project: ProjectRead } | { task: TaskRead }
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const errorMessage = useApiErrorMessage()
  const saveProject = useSaveProjectAsTemplate()
  const saveTask = useSaveTaskAsTemplate()
  const isTask = "task" in source

  const openTemplate = (key: string) =>
    void navigate({ to: "/projects/$projectKey", params: { projectKey: key } })

  const form = useForm({
    defaultValues: {
      target: isTask ? "existing" : "new",
      templateId: "",
      name: "project" in source ? source.project.name : "",
    } as SaveAsTemplateValues,
    validators: {
      onSubmit: z
        .object({
          target: z.enum(["existing", "new"]),
          templateId: z.string(),
          name: z
            .string()
            .trim()
            .max(NAME_MAX, t("projects.form.nameTooLong", { max: NAME_MAX })),
        })
        .refine(
          (values) => values.target !== "existing" || values.templateId !== "",
          {
            path: ["templateId"],
            message: t("templates.fromTemplate.required"),
          },
        )
        .refine((values) => values.target !== "new" || values.name !== "", {
          path: ["name"],
          message: t("projects.form.nameRequired"),
        }),
    },
    onSubmit: async ({ value, formApi }) => {
      try {
        if ("project" in source) {
          const template = await saveProject.mutateAsync({
            projectId: source.project.id,
            data: { name: value.name.trim() },
          })
          void invalidateTasks(queryClient)
          toast.success(t("templates.saveAs.saved", { name: template.name }))
          onDone()
          openTemplate(template.key)
          return
        }
        const copy = await saveTask.mutateAsync({
          taskId: source.task.id,
          data:
            value.target === "existing"
              ? { template_id: value.templateId }
              : { template_name: value.name.trim() },
        })
        // The template's task list and, for a new one, the template list.
        void invalidateTasks(queryClient)
        toast.success(
          t("templates.saveAs.saved", { name: copy.project.name }),
          {
            action: {
              label: t("templates.taskFromTemplate.open"),
              onClick: () => openTemplate(copy.project.key),
            },
          },
        )
        onDone()
      } catch (error) {
        if (!showNameTaken(formApi, error, errorMessage(error))) {
          toast.error(errorMessage(error))
        }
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
        {isTask && (
          <form.Field name="target">
            {(field) => (
              <ToggleGroup
                variant="outline"
                size="sm"
                className="self-start"
                aria-label={t("templates.saveAs.target")}
                value={[field.state.value]}
                onValueChange={(value) => {
                  const next = value[0]
                  if (next === "existing" || next === "new") {
                    field.handleChange(next)
                  }
                }}
              >
                <ToggleGroupItem value="existing">
                  {t("templates.saveAs.existing")}
                </ToggleGroupItem>
                <ToggleGroupItem value="new">
                  {t("templates.saveAs.new")}
                </ToggleGroupItem>
              </ToggleGroup>
            )}
          </form.Field>
        )}
        <form.Subscribe selector={(state) => state.values.target}>
          {(target) =>
            target === "existing" ? (
              <form.Field name="templateId">
                {(field) => {
                  const isInvalid =
                    field.state.meta.isTouched && !field.state.meta.isValid
                  return (
                    <Field data-invalid={isInvalid}>
                      <FieldLabel htmlFor="save-as-template-template">
                        {t("templates.fromTemplate.template")}
                      </FieldLabel>
                      <TemplateSelect
                        id="save-as-template-template"
                        value={field.state.value}
                        invalid={isInvalid}
                        onValueChange={field.handleChange}
                      />
                      {isInvalid && (
                        <FieldError errors={field.state.meta.errors} />
                      )}
                    </Field>
                  )
                }}
              </form.Field>
            ) : (
              <form.Field name="name">
                {(field) => {
                  const isInvalid =
                    field.state.meta.isTouched && !field.state.meta.isValid
                  return (
                    <Field data-invalid={isInvalid}>
                      <FieldLabel htmlFor="save-as-template-name">
                        {t("templates.saveAs.name")}
                      </FieldLabel>
                      <Input
                        id="save-as-template-name"
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(event) =>
                          field.handleChange(event.target.value)
                        }
                        aria-invalid={isInvalid}
                        autoComplete="off"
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
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {t("actions.save")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
