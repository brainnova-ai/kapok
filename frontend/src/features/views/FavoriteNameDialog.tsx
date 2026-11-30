import { useForm } from "@tanstack/react-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"
import { errorCode, useApiErrorMessage } from "@/api/errors"
import { createViewBodyNameMax as NAME_MAX } from "@/api/generated/zod/views/views.zod"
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
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

/** Asks for a favorite's name, to save one or rename it. `onSave` throws the API's error;
 *  a taken name shows on the field. */
export function FavoriteNameDialog({
  open,
  onOpenChange,
  title,
  description,
  initialName = "",
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  initialName?: string
  onSave: (name: string) => Promise<void>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {/* Starts fresh each time it opens. */}
        {open && (
          <NameForm
            initialName={initialName}
            onSave={async (name) => {
              await onSave(name)
              onOpenChange(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function NameForm({
  initialName,
  onSave,
}: {
  initialName: string
  onSave: (name: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const errorMessage = useApiErrorMessage()
  const schema = z.object({
    name: z
      .string()
      .trim()
      .min(1, t("views.form.nameRequired"))
      .max(NAME_MAX, t("views.form.nameTooLong", { max: NAME_MAX })),
  })
  const form = useForm({
    defaultValues: { name: initialName },
    validators: { onSubmit: schema },
    onSubmit: async ({ value, formApi }) => {
      try {
        await onSave(value.name.trim())
      } catch (error) {
        if (errorCode(error) === "view_name_taken") {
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
      <form.Field name="name">
        {(field) => {
          const isInvalid =
            field.state.meta.isTouched && !field.state.meta.isValid
          return (
            <Field data-invalid={isInvalid}>
              <FieldLabel htmlFor={field.name}>
                {t("views.form.name")}
              </FieldLabel>
              <Input
                id={field.name}
                name={field.name}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                placeholder={t("views.form.namePlaceholder")}
                aria-invalid={isInvalid}
                autoComplete="off"
                autoFocus
              />
              {isInvalid && <FieldError errors={field.state.meta.errors} />}
            </Field>
          )
        }}
      </form.Field>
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
