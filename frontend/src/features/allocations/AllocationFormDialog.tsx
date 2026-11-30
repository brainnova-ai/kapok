import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { Trash2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  useCreateAllocation,
  useUpdateAllocation,
} from "@/api/generated/allocations/allocations"
import type { AllocationRead, ProjectRef } from "@/api/generated/model"
import { useListUsers } from "@/api/generated/users/users"
import { invalidateTables } from "@/api/liveUpdates"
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
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ProjectDot } from "@/features/projects/color"
import { DatePicker } from "@/features/tasks/DatePicker"

import {
  allocationFormDefaults,
  allocationFormSchema,
  SOMEONE,
  toAllocationPayload,
} from "./allocationForm"

/** Reservations change the planning too: the same queries the live updates refresh. */
function invalidateAllocations(
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<void> {
  return invalidateTables(queryClient, ["allocations"])
}

/** Deletes (archives) a reservation, with an undo in the toast instead of a
 *  confirmation step. */
export function useDeleteAllocation() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateAllocation()

  async function setArchived(allocation: AllocationRead, archived: boolean) {
    await update.mutateAsync({
      allocationId: allocation.id,
      data: { archived },
    })
    await invalidateAllocations(queryClient)
  }

  return async (allocation: AllocationRead): Promise<boolean> => {
    try {
      await setArchived(allocation, true)
      toast.success(t("allocations.toast.deleted"), {
        action: {
          label: t("actions.undo"),
          onClick: () =>
            void setArchived(allocation, false).catch((error: unknown) =>
              toast.error(errorMessage(error)),
            ),
        },
      })
      return true
    } catch (error) {
      toast.error(errorMessage(error))
      return false
    }
  }
}

/** Creates or changes a reservation of `project`. Opened from the project page, and
 *  from anywhere else that knows the project (e.g. the planning). */
export function AllocationFormDialog({
  open,
  onOpenChange,
  project,
  allocation,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  project: ProjectRef
  /** Change this reservation; create a new one when undefined. */
  allocation?: AllocationRead
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {allocation
              ? t("allocations.form.editTitle")
              : t("allocations.form.createTitle")}
          </DialogTitle>
          <DialogDescription className="flex items-center gap-2">
            <ProjectDot color={project.color} />
            {project.name}
          </DialogDescription>
        </DialogHeader>
        {/* Keyed so the form starts fresh for each reservation and each time it opens. */}
        {open && (
          <AllocationForm
            key={allocation?.id ?? `new-${project.id}`}
            projectId={project.id}
            allocation={allocation}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function AllocationForm({
  projectId,
  allocation,
  onDone,
}: {
  projectId: string
  allocation?: AllocationRead
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const users = useListUsers()
  const create = useCreateAllocation()
  const update = useUpdateAllocation()
  const deleteAllocation = useDeleteAllocation()

  const form = useForm({
    defaultValues: allocationFormDefaults(allocation),
    validators: { onSubmit: allocationFormSchema(t) },
    onSubmit: async ({ value }) => {
      const data = toAllocationPayload(value)
      try {
        if (allocation) {
          await update.mutateAsync({ allocationId: allocation.id, data })
        } else {
          await create.mutateAsync({ data: { project_id: projectId, ...data } })
        }
        await invalidateAllocations(queryClient)
        toast.success(
          allocation
            ? t("allocations.toast.updated")
            : t("allocations.toast.created"),
        )
        onDone()
      } catch (error) {
        toast.error(errorMessage(error))
      }
    },
  })

  // Active people, and whoever the reservation already has if they have left since.
  const people = users.data ?? []
  const current = allocation?.user
  const userItems = [
    { value: SOMEONE, label: t("allocations.someone") },
    ...people.map((user) => ({ value: user.id, label: user.name })),
    ...(current && !people.some((user) => user.id === current.id)
      ? [{ value: current.id, label: current.name }]
      : []),
  ]

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <FieldGroup>
        <form.Field name="userId">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="allocation-person">
                {t("allocations.form.person")}
              </FieldLabel>
              <Select
                items={userItems}
                value={field.state.value}
                onValueChange={(value) => {
                  if (value) field.handleChange(value)
                }}
              >
                <SelectTrigger id="allocation-person" className="w-full">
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
              <FieldDescription>
                {t("allocations.form.personDescription")}
              </FieldDescription>
            </Field>
          )}
        </form.Field>
        <form.Field name="hours">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="allocation-hours">
                  {t("allocations.form.hours")}
                </FieldLabel>
                <Input
                  id="allocation-hours"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("allocations.form.hoursPlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  autoFocus
                  className="font-mono placeholder:font-sans"
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <div className="grid grid-cols-2 gap-4">
          <form.Field name="startsOn">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor="allocation-start">
                    {t("allocations.form.from")}
                  </FieldLabel>
                  <DatePicker
                    id="allocation-start"
                    label={t("allocations.form.from")}
                    value={field.state.value || null}
                    onChange={(value) => {
                      field.handleChange(value ?? "")
                      // A later start moves the end along, so the range stays valid.
                      const end = form.getFieldValue("endsOn")
                      if (value && end && end < value)
                        form.setFieldValue("endsOn", value)
                    }}
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
          <form.Field name="endsOn">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor="allocation-end">
                    {t("allocations.form.to")}
                  </FieldLabel>
                  <DatePicker
                    id="allocation-end"
                    label={t("allocations.form.to")}
                    value={field.state.value || null}
                    onChange={(value) => field.handleChange(value ?? "")}
                  />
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
                <FieldLabel htmlFor="allocation-note">
                  {t("allocations.form.note")}
                </FieldLabel>
                <Input
                  id="allocation-note"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("allocations.form.notePlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
      </FieldGroup>
      <DialogFooter className="mt-6">
        {allocation && (
          // Undo lives in the toast, so no confirmation step.
          <Button
            variant="destructive"
            type="button"
            className="sm:mr-auto"
            onClick={() =>
              void deleteAllocation(allocation).then((done) => {
                if (done) onDone()
              })
            }
          >
            <Trash2Icon data-icon="inline-start" />
            {t("actions.delete")}
          </Button>
        )}
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {allocation ? t("actions.save") : t("actions.create")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
