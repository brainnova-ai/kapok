import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { Trash2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  useCreateWorkSchedule,
  useListWorkSchedules,
  useUpdateWorkSchedule,
} from "@/api/generated/capacity/capacity"
import type { UserRef, WorkScheduleRead } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { DatePicker } from "@/features/tasks/DatePicker"
import { today } from "@/lib/dates"
import { formatDate, formatDurationInput, formatWeekTotal } from "@/lib/format"

import { invalidateCapacity } from "./absenceForm"
import { WEEKDAY_SHORT } from "./labels"
import { scheduleOn } from "./schedule"
import {
  scheduleFormDefaults,
  scheduleFormSchema,
  toSchedulePayload,
} from "./scheduleForm"

/** Someone's weekly hours: the versions so far, and a new one from a date on. */
export function ScheduleDialog({
  open,
  onOpenChange,
  user,
  canEdit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: UserRef
  canEdit: boolean
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("schedule.title", { name: user.name })}</DialogTitle>
          <DialogDescription>{t("schedule.description")}</DialogDescription>
        </DialogHeader>
        {open && (
          <ScheduleContent
            user={user}
            canEdit={canEdit}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ScheduleContent({
  user,
  canEdit,
  onDone,
}: {
  user: UserRef
  canEdit: boolean
  /** Closes the dialog once a new version is saved. */
  onDone: () => void
}) {
  const { t } = useTranslation()
  const versions = useListWorkSchedules({ user_id: user.id })
  const list = versions.data ?? []

  return (
    <div className="flex flex-col gap-6">
      {list.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("schedule.none")}</p>
      ) : (
        <ul className="divide-y border-y">
          {list.map((version) => (
            <VersionRow key={version.id} version={version} canEdit={canEdit} />
          ))}
        </ul>
      )}
      {canEdit && (
        <NewVersionForm
          user={user}
          versions={list}
          onDone={onDone}
          // Starts from the hours in force today, so a change is quick to enter.
          current={scheduleOn(list, today())}
        />
      )}
    </div>
  )
}

function VersionRow({
  version,
  canEdit,
}: {
  version: WorkScheduleRead
  canEdit: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateWorkSchedule()

  async function remove() {
    try {
      await update.mutateAsync({
        scheduleId: version.id,
        data: { archived: true },
      })
      await invalidateCapacity(queryClient)
      toast.success(t("schedule.toast.deleted"), {
        action: {
          label: t("actions.undo"),
          onClick: () =>
            void update
              .mutateAsync({
                scheduleId: version.id,
                data: { archived: false },
              })
              .then(() => invalidateCapacity(queryClient))
              .catch((error: unknown) => toast.error(errorMessage(error))),
        },
      })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <li className="flex items-center gap-3 py-2 text-sm">
      <span className="w-28 shrink-0">
        {t("schedule.validFrom", { date: formatDate(version.valid_from) })}
      </span>
      {/* One line per version; only narrow screens wrap it into two. */}
      <span className="text-muted-foreground grid flex-1 grid-cols-4 gap-x-2 font-mono text-xs sm:grid-cols-7">
        {version.weekday_minutes.map((minutes, day) => (
          <span key={WEEKDAY_SHORT[day]}>
            {WEEKDAY_SHORT[day]} {minutes ? formatDurationInput(minutes) : "–"}
          </span>
        ))}
      </span>
      <span className="font-mono text-xs font-medium">
        {formatWeekTotal(version.weekday_minutes)}
      </span>
      {canEdit && (
        <Hint label={t("schedule.delete")}>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("schedule.delete")}
            onClick={() => void remove()}
          >
            <Trash2Icon />
          </Button>
        </Hint>
      )}
    </li>
  )
}

function NewVersionForm({
  user,
  versions,
  current,
  onDone,
}: {
  user: UserRef
  /** The versions in force: saving on one's start date changes that one's hours. */
  versions: WorkScheduleRead[]
  current?: WorkScheduleRead
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateWorkSchedule()
  const update = useUpdateWorkSchedule()
  const startingOn = (day: string) =>
    versions.find((version) => version.valid_from === day)

  const form = useForm({
    defaultValues: scheduleFormDefaults(current?.weekday_minutes),
    validators: { onSubmit: scheduleFormSchema(t) },
    onSubmit: async ({ value }) => {
      const data = toSchedulePayload(value, user.id)
      if (!data) return
      const existing = startingOn(data.valid_from)
      try {
        if (existing) {
          await update.mutateAsync({
            scheduleId: existing.id,
            data: { weekday_minutes: data.weekday_minutes },
          })
        } else {
          await create.mutateAsync({ data })
        }
        await invalidateCapacity(queryClient)
        toast.success(t("schedule.toast.created"))
        onDone()
      } catch (error) {
        // Also a version someone else just saved for the same day (a toast, so the
        // form stays usable; the list refreshes and the next save changes that one).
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
      <FieldSet>
        <FieldLegend variant="label">{t("schedule.form.title")}</FieldLegend>
        <FieldGroup className="gap-4">
          <form.Field name="validFrom">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor="schedule-valid-from">
                    {t("schedule.form.validFrom")}
                  </FieldLabel>
                  <DatePicker
                    id="schedule-valid-from"
                    label={t("schedule.form.validFrom")}
                    value={field.state.value || null}
                    onChange={(value) => field.handleChange(value ?? "")}
                  />
                  {startingOn(field.state.value) && (
                    <FieldDescription>
                      {t("schedule.form.replaces")}
                    </FieldDescription>
                  )}
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
          <form.Field name="days">
            {(field) => {
              const isInvalid = !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <div className="grid grid-cols-7 gap-2">
                    {field.state.value.map((value, day) => (
                      <div
                        key={WEEKDAY_SHORT[day]}
                        className="flex flex-col gap-1"
                      >
                        <FieldLabel
                          htmlFor={`schedule-day-${day}`}
                          className="text-xs"
                        >
                          {WEEKDAY_SHORT[day]}
                        </FieldLabel>
                        <Input
                          id={`schedule-day-${day}`}
                          value={value}
                          onChange={(event) => {
                            const next = [...field.state.value]
                            next[day] = event.target.value
                            field.handleChange(next)
                          }}
                          onBlur={field.handleBlur}
                          placeholder="0"
                          aria-invalid={isInvalid}
                          className="h-8 px-2 font-mono"
                        />
                      </div>
                    ))}
                  </div>
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
          <form.Subscribe selector={(state) => state.isSubmitting}>
            {(isSubmitting) => (
              <Button
                type="submit"
                className="self-start"
                disabled={isSubmitting}
              >
                {t("schedule.form.save")}
              </Button>
            )}
          </form.Subscribe>
        </FieldGroup>
      </FieldSet>
    </form>
  )
}
