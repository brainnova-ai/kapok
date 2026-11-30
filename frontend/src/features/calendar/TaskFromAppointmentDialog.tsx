import { useForm } from "@tanstack/react-form"
import { useNavigate } from "@tanstack/react-router"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

import type { AppointmentRead, ProjectRead } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { createTaskBodyTitleMax as TITLE_MAX } from "@/api/generated/zod/tasks/tasks.zod"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ProjectDot } from "@/features/projects/color"
import { useTaskMutations } from "@/features/tasks/useTaskMutations"
import { appointmentFields } from "@/features/time/timeEntryForm"
import { useTimeEntryMutations } from "@/features/time/useTimeMutations"
import { formatDate } from "@/lib/format"
import { appointmentTime } from "./CalendarAppointments"

interface TaskFromAppointmentValues {
  title: string
  project: ProjectRead | null
  book: boolean
}

function taskFromAppointmentSchema(t: TFunction) {
  return z.object({
    title: z
      .string()
      .trim()
      .min(1, t("appointments.task.titleRequired"))
      .max(TITLE_MAX, t("appointments.task.titleTooLong", { max: TITLE_MAX })),
    project: z.custom<ProjectRead | null>(
      (value) => value !== null,
      t("appointments.task.projectRequired"),
    ),
    book: z.boolean(),
  }) satisfies z.ZodType<TaskFromAppointmentValues>
}

/** Makes an appointment a task: its title, starting on its day, in a project you pick;
 *  by default its time is booked on the new task right away. */
export function TaskFromAppointmentDialog({
  appointment,
  onOpenChange,
}: {
  /** Open while set. */
  appointment: AppointmentRead | undefined
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={appointment !== undefined} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("appointments.task.title")}</DialogTitle>
          {appointment && (
            <DialogDescription>
              {formatDate(appointment.work_date)},{" "}
              {appointmentTime(appointment)}
            </DialogDescription>
          )}
        </DialogHeader>
        {appointment && (
          <TaskFromAppointmentForm
            key={appointment.id}
            appointment={appointment}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function TaskFromAppointmentForm({
  appointment,
  onDone,
}: {
  appointment: AppointmentRead
  onDone: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const projects = useListProjects()
  const { createTask } = useTaskMutations()
  const { createEntry } = useTimeEntryMutations()
  // Customer projects only: templates take no time.
  const items = (projects.data ?? []).filter((project) => !project.is_template)

  const form = useForm({
    defaultValues: {
      title: appointment.title,
      project: null,
      book: appointment.minutes > 0 && appointment.entry_ids.length === 0,
    } as TaskFromAppointmentValues,
    validators: { onSubmit: taskFromAppointmentSchema(t) },
    onSubmit: async ({ value }) => {
      if (!value.project) return
      const task = await createTask({
        project_id: value.project.id,
        title: value.title.trim(),
        start_date: appointment.work_date,
      })
      if (!task) return
      if (value.book) {
        await createEntry({
          task_id: task.id,
          work_date: appointment.work_date,
          duration_minutes: appointment.minutes,
          note: appointment.title,
          ...appointmentFields(appointment, appointment.work_date),
        })
      }
      onDone()
      toast.success(t("appointments.task.created", { key: task.key }), {
        action: {
          label: t("appointments.task.open"),
          onClick: () =>
            void navigate({
              to: "/tasks/$taskKey",
              params: { taskKey: task.key },
            }),
        },
      })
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
        <form.Field name="title">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="appointment-task-title">
                  {t("appointments.task.name")}
                </FieldLabel>
                <Input
                  id="appointment-task-title"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  aria-invalid={isInvalid}
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="project">
          {(field) => {
            const isInvalid = !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="appointment-task-project">
                  {t("appointments.task.project")}
                </FieldLabel>
                <Combobox
                  items={items}
                  value={field.state.value}
                  onValueChange={(project: ProjectRead | null) =>
                    field.handleChange(project)
                  }
                  itemToStringLabel={(project: ProjectRead) => project.name}
                  isItemEqualToValue={(a: ProjectRead, b: ProjectRead) =>
                    a.id === b.id
                  }
                >
                  <ComboboxInput
                    id="appointment-task-project"
                    placeholder={t("appointments.task.projectPlaceholder")}
                    aria-invalid={isInvalid}
                  />
                  <ComboboxContent>
                    <ComboboxEmpty>
                      {t("appointments.task.noProjects")}
                    </ComboboxEmpty>
                    <ComboboxList>
                      {(project: ProjectRead) => (
                        <ComboboxItem key={project.id} value={project}>
                          <ProjectDot
                            color={project.color}
                            className="size-1.5"
                          />
                          <span className="truncate">{project.name}</span>
                          {project.customer && (
                            <span className="text-muted-foreground ml-auto shrink-0 text-xs">
                              {project.customer.name}
                            </span>
                          )}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        {appointment.minutes > 0 && (
          <form.Field name="book">
            {(field) => (
              <Field orientation="horizontal">
                <Checkbox
                  id="appointment-task-book"
                  checked={field.state.value}
                  onCheckedChange={(checked) => field.handleChange(checked)}
                />
                <FieldLabel htmlFor="appointment-task-book">
                  {t("appointments.task.book")}
                </FieldLabel>
              </Field>
            )}
          </form.Field>
        )}
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {t("appointments.task.create")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
