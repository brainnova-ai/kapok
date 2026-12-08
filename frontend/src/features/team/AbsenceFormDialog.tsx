import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { PlusIcon, Trash2Icon, TriangleAlertIcon, XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  useCreateAbsence,
  useListAbsences,
  useUpdateAbsence,
} from "@/api/generated/capacity/capacity"
import { AbsenceKind, type AbsenceRead } from "@/api/generated/model"
import { useListUsers } from "@/api/generated/users/users"
import { Hint } from "@/components/Hint"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { DatePicker } from "@/features/tasks/DatePicker"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { formatDateRange } from "@/lib/format"
import {
  type AbsenceFormValues,
  absenceFormDefaults,
  absenceFormSchema,
  clockItems,
  invalidateCapacity,
  nextPartialDate,
  overlappingAbsences,
  toAbsencePayload,
} from "./absenceForm"
import { useAbsenceKindLabels, useAbsenceLabel } from "./labels"

/** Enters or changes an absence. Admins can pick the person; others only enter their own. */
export function AbsenceFormDialog({
  open,
  onOpenChange,
  absence,
  day,
  userId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Change this absence; enter a new one when undefined. */
  absence?: AbsenceRead
  /** Prefills a new absence's days. */
  day?: string
  /** A new absence for this person (an admin's pick from a row); default: you. */
  userId?: string
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {absence
              ? t("absences.form.editTitle")
              : t("absences.form.createTitle")}
          </DialogTitle>
        </DialogHeader>
        {/* Keyed so the form starts fresh each time it opens. */}
        {open && (
          <AbsenceForm
            key={absence?.id ?? `new-${userId ?? ""}-${day ?? ""}`}
            absence={absence}
            day={day}
            userId={userId}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function AbsenceForm({
  absence,
  day,
  userId,
  onDone,
}: {
  absence?: AbsenceRead
  day?: string
  userId?: string
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const { isAdmin, me } = useIsAdmin()
  const users = useListUsers()
  const create = useCreateAbsence()
  const update = useUpdateAbsence()
  const kindLabels = useAbsenceKindLabels()

  const form = useForm({
    defaultValues: absenceFormDefaults({
      absence,
      userId: userId ?? me.data?.id ?? "",
      day,
    }),
    validators: { onSubmit: absenceFormSchema(t) },
    onSubmit: async ({ value }) => {
      const data = toAbsencePayload(value)
      try {
        if (absence) {
          const { user_id: _, ...changes } = data
          await update.mutateAsync({ absenceId: absence.id, data: changes })
        } else {
          await create.mutateAsync({ data })
        }
        // Close right away: waiting for the lists kept the form open, and the reloaded
        // list then warned that the absence overlaps itself.
        onDone()
        void invalidateCapacity(queryClient)
        toast.success(
          absence ? t("absences.toast.updated") : t("absences.toast.created"),
        )
      } catch (error) {
        toast.error(errorMessage(error))
      }
    },
  })

  async function remove() {
    if (!absence) return
    try {
      await update.mutateAsync({
        absenceId: absence.id,
        data: { archived: true },
      })
      onDone()
      void invalidateCapacity(queryClient)
      toast.success(t("absences.toast.deleted"), {
        action: {
          label: t("actions.undo"),
          onClick: () =>
            void update
              .mutateAsync({ absenceId: absence.id, data: { archived: false } })
              .then(() => invalidateCapacity(queryClient))
              .catch((error: unknown) => toast.error(errorMessage(error))),
        },
      })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const kindItems = Object.values(AbsenceKind).map((kind) => ({
    value: kind,
    label: kindLabels[kind],
  }))
  const userItems = (users.data ?? []).map((user) => ({
    value: user.id,
    label: user.name,
  }))

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <FieldGroup>
        {isAdmin && !absence && (
          <form.Field name="userId">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="absence-person">
                  {t("absences.form.person")}
                </FieldLabel>
                <Select
                  items={userItems}
                  value={field.state.value || null}
                  onValueChange={(value) => field.handleChange(value ?? "")}
                >
                  <SelectTrigger id="absence-person" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {userItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </form.Field>
        )}
        <form.Field name="kind">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="absence-kind">
                {t("absences.form.kind")}
              </FieldLabel>
              <Select
                items={kindItems}
                value={field.state.value}
                onValueChange={(value) => {
                  if (value) field.handleChange(value)
                }}
              >
                <SelectTrigger id="absence-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {kindItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </form.Field>
        <div className="grid grid-cols-2 gap-4">
          <form.Field name="startDate">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="absence-start">
                  {t("absences.form.from")}
                </FieldLabel>
                <DatePicker
                  clearable={false}
                  id="absence-start"
                  label={t("absences.form.from")}
                  value={field.state.value || null}
                  onChange={(value) => {
                    field.handleChange(value ?? "")
                    // A later start moves the end along, so the range stays valid.
                    const end = form.getFieldValue("endDate")
                    if (value && (!end || end < value))
                      form.setFieldValue("endDate", value)
                  }}
                />
              </Field>
            )}
          </form.Field>
          <form.Field name="endDate">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor="absence-end">
                    {t("absences.form.to")}
                  </FieldLabel>
                  <DatePicker
                    clearable={false}
                    id="absence-end"
                    label={t("absences.form.to")}
                    value={field.state.value || null}
                    onChange={(value) => field.handleChange(value ?? "")}
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
        </div>
        {/* Whole days by default; a row makes one day off for only some hours. */}
        <form.Field name="partialDays" mode="array">
          {(list) => {
            const listInvalid = !list.state.meta.isValid
            return (
              <Field data-invalid={listInvalid}>
                <FieldLabel>{t("absences.form.hours")}</FieldLabel>
                <FieldDescription>
                  {t("absences.form.hoursDescription")}
                </FieldDescription>
                {list.state.value.map((_, index) => (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id; the form addresses them by index
                    key={index}
                    className="flex flex-col gap-1"
                  >
                    {/* One line: the day, then from – to. */}
                    <div className="flex items-center gap-2">
                      <form.Field name={`partialDays[${index}].date`}>
                        {(field) => (
                          <DatePicker
                            clearable={false}
                            label={t("absences.form.hoursDate")}
                            value={field.state.value || null}
                            onChange={(value) =>
                              field.handleChange(value ?? "")
                            }
                          />
                        )}
                      </form.Field>
                      {(["start", "end"] as const).map((bound) => (
                        <form.Field
                          key={bound}
                          name={`partialDays[${index}].${bound}`}
                        >
                          {(field) => {
                            const items = clockItems(field.state.value)
                            return (
                              <>
                                {bound === "end" && (
                                  <span
                                    aria-hidden
                                    className="text-muted-foreground"
                                  >
                                    –
                                  </span>
                                )}
                                <Select
                                  items={items}
                                  value={field.state.value || null}
                                  onValueChange={(value) => {
                                    if (value) field.handleChange(value)
                                  }}
                                >
                                  <SelectTrigger
                                    size="sm"
                                    aria-label={
                                      bound === "start"
                                        ? t("absences.form.hoursFrom")
                                        : t("absences.form.hoursTo")
                                    }
                                    aria-invalid={!field.state.meta.isValid}
                                    className="w-24 font-mono"
                                  >
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {items.map((item) => (
                                      <SelectItem
                                        key={item.value}
                                        value={item.value}
                                        className="font-mono"
                                      >
                                        {item.label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </>
                            )
                          }}
                        </form.Field>
                      ))}
                      <Hint label={t("absences.form.hoursRemove")}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("absences.form.hoursRemove")}
                          onClick={() => list.removeValue(index)}
                        >
                          <XIcon />
                        </Button>
                      </Hint>
                    </div>
                    {/* The end before the start lands on the end. */}
                    <form.Field name={`partialDays[${index}].end`}>
                      {(field) =>
                        !field.state.meta.isValid && (
                          <FieldError errors={field.state.meta.errors} />
                        )
                      }
                    </form.Field>
                  </div>
                ))}
                {listInvalid && <FieldError errors={list.state.meta.errors} />}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={() =>
                    list.pushValue({
                      date: nextPartialDate(form.state.values),
                      start: "08:00",
                      end: "12:00",
                    })
                  }
                >
                  <PlusIcon data-icon="inline-start" />
                  {t("absences.form.hoursAdd")}
                </Button>
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="note">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="absence-note">
                  {t("absences.form.note")}
                </FieldLabel>
                <Input
                  id="absence-note"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("absences.form.notePlaceholder")}
                  aria-invalid={isInvalid}
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        {/* Not while saving: the live update lists the new absence before the save
            answers (the calendar sync comes in between), and the form would warn about
            itself. */}
        <form.Subscribe
          selector={(state) => [state.values, state.isSubmitting] as const}
        >
          {([values, isSubmitting]) =>
            !isSubmitting && (
              <OverlapWarning values={values} self={absence?.id} />
            )
          }
        </form.Subscribe>
      </FieldGroup>
      <DialogFooter className="mt-6">
        {absence && (
          // Undo lives in the toast, so no confirmation step.
          <Button
            variant="destructive"
            type="button"
            className="sm:mr-auto"
            disabled={update.isPending}
            onClick={() => void remove()}
          >
            <Trash2Icon data-icon="inline-start" />
            {t("actions.delete")}
          </Button>
        )}
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe
          selector={(state) => [state.values, state.isSubmitting] as const}
        >
          {([values, isSubmitting]) => (
            <SaveButton
              values={values}
              self={absence?.id}
              isSubmitting={isSubmitting}
            />
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}

/** The person's other absences that share days or times with the form's (the same request
 *  for the warning and the save button). */
function useOverlaps(values: AbsenceFormValues, self?: string): AbsenceRead[] {
  const valid =
    values.userId !== "" &&
    values.startDate !== "" &&
    values.endDate !== "" &&
    values.startDate <= values.endDate
  const others = useListAbsences(
    {
      date_from: values.startDate,
      date_to: values.endDate,
      user_id: [values.userId],
    },
    { query: { enabled: valid } },
  )
  return valid ? overlappingAbsences(values, others.data ?? [], self) : []
}

/** Saves, unless the absence overlaps another one of the person's: one person can't be
 *  away twice at the same time (the backend refuses it too). */
function SaveButton({
  values,
  self,
  isSubmitting,
}: {
  values: AbsenceFormValues
  self?: string
  isSubmitting: boolean
}) {
  const { t } = useTranslation()
  const blocked = useOverlaps(values, self).length > 0
  return (
    <Button type="submit" disabled={isSubmitting || blocked}>
      {t("actions.save")}
    </Button>
  )
}

/** Says while typing which of the person's absences share days or times with this one;
 *  saving waits until none do (e.g. shorten the vacation first for days sick). */
function OverlapWarning({
  values,
  self,
}: {
  values: AbsenceFormValues
  self?: string
}) {
  const { t } = useTranslation()
  const absenceLabel = useAbsenceLabel()
  const overlaps = useOverlaps(values, self)
  if (overlaps.length === 0) return null

  return (
    <Alert variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>
        {t("absences.form.overlapTitle", {
          name: overlaps[0]?.user.name ?? "",
        })}
      </AlertTitle>
      <AlertDescription>
        <ul>
          {overlaps.map((other) => (
            <li key={other.id}>
              {formatDateRange(other.start_date, other.end_date)}:{" "}
              {/* Times only when it is a single day. */}
              {absenceLabel(
                other,
                other.start_date === other.end_date ? other.start_date : "",
              )}
            </li>
          ))}
        </ul>
        <p>{t("absences.form.overlapHint")}</p>
      </AlertDescription>
    </Alert>
  )
}
