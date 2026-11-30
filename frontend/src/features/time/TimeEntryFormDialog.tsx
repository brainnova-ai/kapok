import { useForm } from "@tanstack/react-form"
import { CalendarOffIcon, Trash2Icon, UsersIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type {
  AppointmentRead,
  BilledPeriodRead,
  TaskRef,
  TimeEntryRead,
} from "@/api/generated/model"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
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
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { DatePicker } from "@/features/tasks/DatePicker"
import { useInstance } from "@/lib/instance"
import { BilledLockNotice, LockedAlert, useBilledLock } from "./BilledLock"

import { JourFixeDialog } from "./JourFixeDialog"
import { TaskPicker } from "./TaskPicker"
import {
  appointmentFields,
  type BillableChoice,
  timeEntryFormDefaults,
  timeEntryFormSchema,
  toTimeEntryCreate,
  toTimeEntryUpdate,
} from "./timeEntryForm"
import { useTimeEntryMutations } from "./useTimeMutations"

interface TimeEntryFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Edit this entry; log a new one when undefined. */
  entry?: TimeEntryRead
  /** Prefills a new entry. */
  task?: TaskRef
  workDate?: string
  /** Logs the new entry for this user instead of yourself (admins only). */
  userId?: string
  /** Books this appointment of your calendar: prefills it and marks it booked. */
  appointment?: AppointmentRead
}

export function TimeEntryFormDialog({
  open,
  onOpenChange,
  entry,
  onAbsence,
  ...prefill
}: TimeEntryFormDialogProps & {
  /** Offers "Abwesenheit" next to the title (new entries): the day off instead of time. */
  onAbsence?: () => void
}) {
  const { t } = useTranslation()
  // A jour fixe instead: the time of a meeting split across projects (your own time).
  const [jourFixe, setJourFixe] = useState(false)
  // Only where a jour fixe is split across projects (JOUR_FIXE).
  const offerJourFixe =
    useInstance().jourFixe && !entry && !prefill.userId && !prefill.appointment

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          {/* The buttons stop short of the close button in the corner. */}
          <DialogHeader className="flex-row flex-wrap items-center gap-2 pr-8">
            <DialogTitle className="mr-auto">
              {entry ? t("time.form.editTitle") : t("time.form.createTitle")}
            </DialogTitle>
            {offerJourFixe && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onOpenChange(false)
                  setJourFixe(true)
                }}
              >
                <UsersIcon data-icon="inline-start" />
                {t("jourFixe.button")}
              </Button>
            )}
            {onAbsence && !entry && (
              <Button variant="outline" size="sm" onClick={onAbsence}>
                <CalendarOffIcon data-icon="inline-start" />
                {t("absences.short")}
              </Button>
            )}
          </DialogHeader>
          {/* Keyed so the form starts fresh for each entry and each time it opens. */}
          {open && (
            <TimeEntryForm
              key={entry?.id ?? prefill.appointment?.id ?? "new"}
              entry={entry}
              {...prefill}
              onDone={() => onOpenChange(false)}
            />
          )}
        </DialogContent>
      </Dialog>
      <JourFixeDialog
        open={jourFixe}
        onOpenChange={setJourFixe}
        workDate={prefill.workDate}
      />
    </>
  )
}

function TimeEntryForm({
  entry,
  task,
  workDate,
  userId,
  appointment,
  onDone,
}: Omit<TimeEntryFormDialogProps, "open" | "onOpenChange"> & {
  onDone: () => void
}) {
  const { t } = useTranslation()
  const { createEntry, updateEntry, deleteEntry } = useTimeEntryMutations()

  const billableItems: { value: BillableChoice; label: string }[] = [
    ...(entry
      ? []
      : [{ value: "inherit" as const, label: t("time.billable.inherit") }]),
    { value: "yes", label: t("time.billable.yes") },
    { value: "no", label: t("time.billable.no") },
  ]

  const form = useForm({
    defaultValues: timeEntryFormDefaults({
      entry,
      task,
      workDate,
      appointment,
    }),
    validators: { onSubmit: timeEntryFormSchema(t) },
    onSubmit: async ({ value }) => {
      const saved = entry
        ? await updateEntry(entry.id, toTimeEntryUpdate(entry, value))
        : await createEntry({
            ...toTimeEntryCreate(value),
            user_id: userId,
            ...appointmentFields(appointment, value.workDate),
          })
      if (saved) {
        toast.success(
          t(entry ? "time.toast.updated" : "time.toast.created", {
            key: saved.task.key,
          }),
        )
        onDone()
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
        <form.Field name="task">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="entry-task">
                  {t("time.form.task")}
                </FieldLabel>
                <TaskPicker
                  id="entry-task"
                  recent
                  value={field.state.value}
                  onChange={(value) => field.handleChange(value)}
                  aria-invalid={isInvalid}
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <div className="grid grid-cols-2 gap-4">
          <form.Field name="workDate">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor="entry-date">
                    {t("time.form.date")}
                  </FieldLabel>
                  <DatePicker
                    id="entry-date"
                    label={t("time.form.date")}
                    value={field.state.value || null}
                    onChange={(value) => field.handleChange(value ?? "")}
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
          <form.Field name="duration">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor={field.name}>
                    {t("time.form.duration")}
                  </FieldLabel>
                  <Input
                    id={field.name}
                    name={field.name}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    placeholder={t("time.form.durationPlaceholder")}
                    aria-invalid={isInvalid}
                    autoComplete="off"
                    autoFocus={Boolean(task) && !entry}
                    className="font-mono placeholder:font-sans"
                  />
                  <FieldDescription>
                    {t("time.form.durationDescription")}
                  </FieldDescription>
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
        </div>
        <form.Field name="note">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor={field.name}>
                  {t("time.form.note")}
                </FieldLabel>
                <Textarea
                  id={field.name}
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("time.form.notePlaceholder")}
                  aria-invalid={isInvalid}
                  rows={2}
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="billable">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="entry-billable">
                {t("time.form.billable")}
              </FieldLabel>
              <Select
                items={billableItems}
                value={field.state.value}
                onValueChange={(value) => {
                  if (value !== null) field.handleChange(value)
                }}
              >
                <SelectTrigger id="entry-billable" size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {billableItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </form.Field>
      </FieldGroup>
      {/* Asks while typing whether the customer's month is invoiced, not just on save. */}
      <form.Subscribe
        selector={(state) =>
          [
            state.isSubmitting,
            state.values.task?.id,
            state.values.workDate,
          ] as const
        }
      >
        {([isSubmitting, taskId, workDate]) => (
          <FormEnd
            entry={entry}
            taskId={taskId}
            workDate={workDate}
            isSubmitting={isSubmitting}
            submitLabel={
              entry ? t("actions.save") : t("time.form.submitCreate")
            }
            onDelete={
              entry && !entry.locked
                ? async () => {
                    if (await deleteEntry(entry)) onDone()
                  }
                : undefined
            }
          />
        )}
      </form.Subscribe>
    </form>
  )
}

/** The lock notice and the buttons, sharing one lookup of the lock on the form's task and
 *  date: saving into an invoiced month, or changing an entry in one, isn't possible. */
function FormEnd({
  entry,
  taskId,
  workDate,
  isSubmitting,
  submitLabel,
  onDelete,
}: {
  entry?: TimeEntryRead
  taskId: string | undefined
  workDate: string
  isSubmitting: boolean
  submitLabel: string
  /** Shown only for entries that may be deleted. */
  onDelete?: () => Promise<void>
}) {
  const { t } = useTranslation()
  const lock = useBilledLock(taskId, workDate)

  return (
    <>
      <LockedNotice lock={lock} entry={entry} />
      <DialogFooter className="mt-6">
        {onDelete && (
          // Undo lives in the toast, so no confirmation step.
          <Button
            variant="destructive"
            type="button"
            className="sm:mr-auto"
            onClick={() => void onDelete()}
          >
            <Trash2Icon data-icon="inline-start" />
            {t("actions.delete")}
          </Button>
        )}
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <Button
          type="submit"
          disabled={isSubmitting || Boolean(entry?.locked) || Boolean(lock)}
        >
          {submitLabel}
        </Button>
      </DialogFooter>
    </>
  )
}

/** The invoiced month the form's task and date fall into, or the entry's own lock. */
function LockedNotice({
  lock,
  entry,
}: {
  lock: BilledPeriodRead | null | undefined
  entry?: TimeEntryRead
}) {
  const { t } = useTranslation()
  if (lock) return <BilledLockNotice lock={lock} className="mt-4" />
  if (entry?.locked) {
    // Moved to an open month in the form, but the entry itself still sits in a locked one.
    return (
      <LockedAlert className="mt-4">{t("billing.entryLocked")}</LockedAlert>
    )
  }
  return null
}
