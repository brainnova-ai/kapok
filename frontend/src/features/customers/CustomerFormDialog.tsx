import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { errorCode, useApiErrorMessage } from "@/api/errors"
import {
  getListCustomersQueryKey,
  useCreateCustomer,
  useUpdateCustomer,
} from "@/api/generated/customers/customers"
import type { CustomerRead } from "@/api/generated/model"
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
  ApplyRateDialog,
  type RateTarget,
} from "@/features/rates/ApplyRateDialog"
import { useIsAdmin } from "@/hooks/use-is-admin"

import { CustomerLogoField } from "./CustomerLogoField"

import {
  customerFormDefaults,
  customerFormSchema,
  toCustomerPayload,
} from "./customerForm"

interface CustomerFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Edit this customer; create a new one when undefined. */
  customer?: CustomerRead
}

export function CustomerFormDialog({
  open,
  onOpenChange,
  customer,
}: CustomerFormDialogProps) {
  const { t } = useTranslation()
  // A changed rate, after saving: whether it's for time already logged too (admins).
  const [rateTarget, setRateTarget] = useState<RateTarget | null>(null)

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {customer
                ? t("customers.form.editTitle")
                : t("customers.form.createTitle")}
            </DialogTitle>
          </DialogHeader>
          {/* Keyed so the form starts fresh for each customer and each time it opens. */}
          {open && (
            <CustomerForm
              key={customer?.id ?? "new"}
              customer={customer}
              onDone={() => onOpenChange(false)}
              onRateChanged={setRateTarget}
            />
          )}
        </DialogContent>
      </Dialog>
      <ApplyRateDialog
        target={rateTarget}
        onClose={() => setRateTarget(null)}
      />
    </>
  )
}

function CustomerForm({
  customer,
  onDone,
  onRateChanged,
}: {
  customer?: CustomerRead
  onDone: () => void
  onRateChanged: (target: RateTarget) => void
}) {
  const { t } = useTranslation()
  const { isAdmin } = useIsAdmin()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateCustomer()
  const update = useUpdateCustomer()

  const form = useForm({
    defaultValues: customerFormDefaults(customer),
    validators: { onSubmit: customerFormSchema(t) },
    onSubmit: async ({ value, formApi }) => {
      const data = toCustomerPayload(value)
      try {
        const saved = customer
          ? await update.mutateAsync({ customerId: customer.id, data })
          : await create.mutateAsync({ data })
        void queryClient.invalidateQueries({
          queryKey: getListCustomersQueryKey(),
        })
        toast.success(
          t(customer ? "customers.toast.updated" : "customers.toast.created", {
            name: saved.name,
          }),
        )
        onDone()
        const rate = saved.default_hourly_rate_cents
        if (
          isAdmin &&
          customer &&
          rate != null &&
          rate !== customer.default_hourly_rate_cents
        ) {
          onRateChanged({
            kind: "customer",
            id: saved.id,
            name: saved.name,
            rateCents: rate,
          })
        }
      } catch (error) {
        if (errorCode(error) === "customer_name_taken") {
          // Show it on the field it belongs to.
          formApi.setFieldMeta("name", (meta) => ({
            ...meta,
            errorMap: {
              ...meta.errorMap,
              onSubmit: { message: errorMessage(error) },
            },
          }))
        } else {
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
        <form.Field name="name">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor={field.name}>
                  {t("customers.form.name")}
                </FieldLabel>
                <Input
                  id={field.name}
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("customers.form.namePlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  autoFocus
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
                <FieldLabel htmlFor={field.name}>
                  {t("customers.form.rate")}
                </FieldLabel>
                <Input
                  id={field.name}
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("customers.form.ratePlaceholder")}
                  aria-invalid={isInvalid}
                  inputMode="decimal"
                  autoComplete="off"
                  className="font-mono placeholder:font-sans"
                />
                <FieldDescription>
                  {t("customers.form.rateDescription")}
                </FieldDescription>
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="website">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor={field.name}>
                  {t("customers.form.website")}
                </FieldLabel>
                <Input
                  id={field.name}
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("customers.form.websitePlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  spellCheck={false}
                />
                <FieldDescription>
                  {t("customers.form.websiteDescription")}
                </FieldDescription>
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        {customer && <CustomerLogoField customerId={customer.id} />}
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {customer ? t("actions.save") : t("actions.create")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
