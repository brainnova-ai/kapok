import { useForm } from "@tanstack/react-form"
import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { LockIcon, LockOpenIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

import { useApiErrorMessage } from "@/api/errors"
import {
  useCreateBilledPeriod,
  useUpdateBilledPeriod,
} from "@/api/generated/billing/billing"
import type { BilledPeriodRead, CustomerRef } from "@/api/generated/model"
import { createBilledPeriodBodyNoteMax as NOTE_MAX } from "@/api/generated/zod/billing/billing.zod"
import { invalidateTables } from "@/api/liveUpdates"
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
import { Badge } from "@/components/ui/badge"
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DatePicker } from "@/features/tasks/DatePicker"
import { today } from "@/lib/dates"
import { formatDate, formatMonthYear } from "@/lib/format"

import type { BillingBlocker, BillingMonth } from "./reportFilters"

/** Locks and unlocks change what can be edited, and the reports show them. */
function invalidateBilling(queryClient: QueryClient): Promise<void> {
  return invalidateTables(queryClient, ["billed_periods"])
}

/** A customer's month in the report: invoiced and locked (with the date, and the note in
 *  a tooltip), or open. Admins lock and unlock it here; while the report can't (see
 *  `billingMonth`), the action shows disabled with the reason in a tooltip. */
export function BillingCell({
  customer,
  billing,
  period,
  isAdmin,
}: {
  customer: CustomerRef
  billing: BillingMonth
  period?: BilledPeriodRead
  isAdmin: boolean
}) {
  const { t } = useTranslation()
  const [locking, setLocking] = useState(false)

  if (period) {
    return (
      <span className="flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger render={<Badge variant="secondary" />}>
            <LockIcon data-icon="inline-start" />
            {t("billing.invoicedOn", { date: formatDate(period.invoiced_on) })}
          </TooltipTrigger>
          <TooltipContent>{period.note || t("billing.locked")}</TooltipContent>
        </Tooltip>
        {isAdmin &&
          (billing.unlockBlocker ? (
            <Unavailable blocker={billing.unlockBlocker}>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("billing.unlock")}
                disabled
              >
                <LockOpenIcon />
              </Button>
            </Unavailable>
          ) : (
            <UnlockButton customer={customer} period={period} />
          ))}
      </span>
    )
  }

  if (!isAdmin) return <span className="text-muted-foreground">–</span>
  const lockButton = (
    <Button
      variant="outline"
      size="xs"
      disabled={billing.lockBlocker !== null}
      onClick={() => setLocking(true)}
    >
      <LockIcon data-icon="inline-start" />
      {t("billing.lock")}
    </Button>
  )
  if (billing.lockBlocker) {
    return <Unavailable blocker={billing.lockBlocker}>{lockButton}</Unavailable>
  }
  return (
    <>
      {lockButton}
      <LockDialog
        open={locking}
        onOpenChange={setLocking}
        customer={customer}
        month={billing.month}
      />
    </>
  )
}

/** A disabled action with the reason in a tooltip. A disabled button ignores the pointer,
 *  so the wrapper gets the hover. */
function Unavailable({
  blocker,
  children,
}: {
  blocker: BillingBlocker
  children: ReactElement
}) {
  const { t } = useTranslation()
  const reasons: Record<BillingBlocker, string> = {
    month_not_over: t("billing.unavailable.monthNotOver"),
    filtered: t("billing.unavailable.filtered"),
  }
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{reasons[blocker]}</TooltipContent>
    </Tooltip>
  )
}

/** Unlocks the month after a confirmation: there is no undo, the invoice date and note go
 *  with the lock. */
function UnlockButton({
  customer,
  period,
}: {
  customer: CustomerRef
  period: BilledPeriodRead
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateBilledPeriod()
  const [confirming, setConfirming] = useState(false)
  const names = {
    customer: customer.name,
    month: formatMonthYear(period.month),
  }

  async function unlock() {
    try {
      await update.mutateAsync({
        periodId: period.id,
        data: { archived: true },
      })
      setConfirming(false)
      await invalidateBilling(queryClient)
      toast.success(t("billing.toast.unlocked", names))
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("billing.unlock")}
              onClick={() => setConfirming(true)}
            />
          }
        >
          <LockOpenIcon />
        </TooltipTrigger>
        <TooltipContent>{t("billing.unlock")}</TooltipContent>
      </Tooltip>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("billing.unlockDialog.title", names)}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("billing.unlockDialog.description", {
                date: formatDate(period.invoiced_on),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={update.isPending}
              onClick={() => void unlock()}
            >
              <LockOpenIcon data-icon="inline-start" />
              {t("billing.unlock")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function LockDialog({
  open,
  onOpenChange,
  customer,
  month,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  customer: CustomerRef
  month: string
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("billing.dialog.title", {
              customer: customer.name,
              month: formatMonthYear(month),
            })}
          </DialogTitle>
          <DialogDescription>
            {t("billing.dialog.description")}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <LockForm
            customer={customer}
            month={month}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function LockForm({
  customer,
  month,
  onDone,
}: {
  customer: CustomerRef
  month: string
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateBilledPeriod()

  const form = useForm({
    defaultValues: { invoicedOn: today(), note: "" },
    validators: {
      onSubmit: z.object({
        invoicedOn: z.string().min(1, t("billing.dialog.dateRequired")),
        note: z
          .string()
          .max(NOTE_MAX, t("billing.dialog.noteTooLong", { max: NOTE_MAX })),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await create.mutateAsync({
          data: {
            customer_id: customer.id,
            month,
            invoiced_on: value.invoicedOn,
            note: value.note.trim(),
          },
        })
        await invalidateBilling(queryClient)
        toast.success(
          t("billing.toast.locked", {
            customer: customer.name,
            month: formatMonthYear(month),
          }),
        )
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
        <form.Field name="invoicedOn">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="billing-invoiced-on">
                  {t("billing.dialog.invoicedOn")}
                </FieldLabel>
                <DatePicker
                  id="billing-invoiced-on"
                  label={t("billing.dialog.invoicedOn")}
                  value={field.state.value || null}
                  onChange={(value) => field.handleChange(value ?? "")}
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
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
                <FieldLabel htmlFor="billing-note">
                  {t("billing.dialog.note")}
                </FieldLabel>
                <Input
                  id="billing-note"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("billing.dialog.notePlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                />
                <FieldDescription>
                  {t("billing.dialog.noteDescription")}
                </FieldDescription>
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              <LockIcon data-icon="inline-start" />
              {t("billing.lock")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
