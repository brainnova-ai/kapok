import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { XIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  useCreateCostRate,
  useUpdateCostRate,
} from "@/api/generated/costs/costs"
import type { CostRateRead, UserRead } from "@/api/generated/model"
import { queryPrefixesFor, refresh } from "@/api/liveUpdates"
import { Hint } from "@/components/Hint"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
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
import { DatePicker } from "@/features/tasks/DatePicker"
import { formatDate, formatEuro } from "@/lib/format"

import {
  costRateFormDefaults,
  costRateFormSchema,
  toCostRatePayload,
} from "./costRateForm"
import { ratesOf } from "./costRates"

/** Rates and reports change together. */
function invalidateCosts(
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<void> {
  // The same queries the live updates refresh for this table.
  return refresh(queryClient, queryPrefixesFor(["cost_rates"]))
}

/** Someone's internal hourly cost: the versions so far, and a new one from a date on. */
export function CostRateDialog({
  user,
  rates,
  onOpenChange,
}: {
  user: UserRead
  rates: CostRateRead[]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateCostRate()
  const versions = ratesOf(rates, user.id)
  // The rate stays set while the confirmation closes, so its text doesn't vanish first.
  const [confirming, setConfirming] = useState<{
    open: boolean
    rate?: CostRateRead
  }>({ open: false })

  async function setArchived(rate: CostRateRead, archived: boolean) {
    await update.mutateAsync({ rateId: rate.id, data: { archived } })
    await invalidateCosts(queryClient)
  }

  // Deleting changes past costs and margins, so it asks first; the toast offers an undo.
  async function remove(rate: CostRateRead) {
    try {
      await setArchived(rate, true)
      toast.success(t("costRates.toast.removed"), {
        action: {
          label: t("actions.undo"),
          onClick: () => void restore(rate),
        },
      })
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setConfirming({ open: false, rate })
    }
  }

  async function restore(rate: CostRateRead) {
    try {
      await setArchived(rate, false)
    } catch (error) {
      // E.g. a new rate on the same date in the meantime.
      toast.error(errorMessage(error))
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("costRates.dialog.title", { name: user.name })}
          </DialogTitle>
          <DialogDescription>
            {t("costRates.dialog.description")}
          </DialogDescription>
        </DialogHeader>
        {versions.length > 0 && (
          <ul className="divide-y border-y text-sm">
            {versions.map((rate) => (
              <li key={rate.id} className="flex items-center gap-3 px-2 py-1.5">
                <span className="text-muted-foreground w-36">
                  {t("costRates.dialog.from", {
                    date: formatDate(rate.valid_from),
                  })}
                </span>
                <span className="flex-1 font-mono">
                  {t("costRates.perHour", {
                    amount: formatEuro(rate.hourly_cost_cents),
                  })}
                </span>
                <Hint
                  label={t("costRates.dialog.remove", {
                    date: formatDate(rate.valid_from),
                  })}
                >
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("costRates.dialog.remove", {
                      date: formatDate(rate.valid_from),
                    })}
                    disabled={update.isPending}
                    onClick={() => setConfirming({ open: true, rate })}
                  >
                    <XIcon />
                  </Button>
                </Hint>
              </li>
            ))}
          </ul>
        )}
        <NewRateForm
          userId={user.id}
          versions={versions}
          onDone={() => onOpenChange(false)}
        />
        <AlertDialog
          open={confirming.open}
          onOpenChange={(open) => {
            // Stays open while the request runs.
            if (!open && !update.isPending)
              setConfirming({ ...confirming, open })
          }}
        >
          {/* Smaller than the rate dialog it opens over, so it reads as a layer on top. */}
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("costRates.removeConfirm.title")}
              </AlertDialogTitle>
              {confirming.rate && (
                <AlertDialogDescription>
                  {t("costRates.removeConfirm.description", {
                    amount: t("costRates.perHour", {
                      amount: formatEuro(confirming.rate.hourly_cost_cents),
                    }),
                    date: formatDate(confirming.rate.valid_from),
                  })}
                </AlertDialogDescription>
              )}
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={update.isPending}>
                {t("actions.cancel")}
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={update.isPending}
                onClick={() => {
                  if (confirming.rate) void remove(confirming.rate)
                }}
              >
                {t("actions.delete")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}

function NewRateForm({
  userId,
  versions,
  onDone,
}: {
  userId: string
  /** The versions in force: saving on one's start date changes that one's rate. */
  versions: CostRateRead[]
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateCostRate()
  const update = useUpdateCostRate()
  const startingOn = (day: string) =>
    versions.find((rate) => rate.valid_from === day)

  const form = useForm({
    defaultValues: costRateFormDefaults(),
    validators: { onSubmit: costRateFormSchema(t) },
    onSubmit: async ({ value }) => {
      const data = toCostRatePayload(value, userId)
      // No amount typed (e.g. after only deleting a rate): nothing to save.
      if (!data) {
        onDone()
        return
      }
      const existing = startingOn(data.valid_from)
      try {
        if (existing) {
          await update.mutateAsync({
            rateId: existing.id,
            data: { hourly_cost_cents: data.hourly_cost_cents },
          })
        } else {
          await create.mutateAsync({ data })
        }
        await invalidateCosts(queryClient)
        toast.success(t("costRates.toast.saved"))
        onDone()
      } catch (error) {
        // Also a rate someone else just saved for the same day (a toast, so the form
        // stays usable; the list refreshes and the next save changes that one).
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
        <div className="grid grid-cols-2 gap-4">
          <form.Field name="validFrom">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor="cost-valid-from">
                    {t("costRates.dialog.validFrom")}
                  </FieldLabel>
                  <DatePicker
                    id="cost-valid-from"
                    label={t("costRates.dialog.validFrom")}
                    value={field.state.value || null}
                    onChange={(value) => field.handleChange(value ?? "")}
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
          <form.Field name="rate">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor="cost-rate">
                    {t("costRates.dialog.rate")}
                  </FieldLabel>
                  <Input
                    id="cost-rate"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    placeholder={t("costRates.dialog.ratePlaceholder")}
                    aria-invalid={isInvalid}
                    inputMode="decimal"
                    autoComplete="off"
                    className="font-mono placeholder:font-sans"
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
        </div>
        <form.Subscribe selector={(state) => state.values.validFrom}>
          {(validFrom) => (
            <FieldDescription>
              {startingOn(validFrom)
                ? t("costRates.dialog.replaces")
                : t("costRates.dialog.newDescription")}
            </FieldDescription>
          )}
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
