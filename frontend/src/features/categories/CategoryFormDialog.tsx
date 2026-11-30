import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { errorCode, useApiErrorMessage } from "@/api/errors"
import {
  getListCategoriesQueryKey,
  useCreateCategory,
  useUpdateCategory,
} from "@/api/generated/categories/categories"
import type { CategoryRead } from "@/api/generated/model"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"

import { categoryFormSchema } from "./categoryForm"

/** Add a category, or rename one (admins). */
export function CategoryFormDialog({
  open,
  onOpenChange,
  category,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Rename this one; add a new one when undefined. */
  category?: CategoryRead
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {category
              ? t("categories.form.editTitle")
              : t("categories.form.createTitle")}
          </DialogTitle>
        </DialogHeader>
        {/* Keyed so the form starts fresh each time it opens. */}
        {open && (
          <CategoryForm
            key={category?.id ?? "new"}
            category={category}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function CategoryForm({
  category,
  onDone,
}: {
  category?: CategoryRead
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateCategory()
  const update = useUpdateCategory()

  const form = useForm({
    defaultValues: { name: category?.name ?? "" },
    validators: { onSubmit: categoryFormSchema(t) },
    onSubmit: async ({ value, formApi }) => {
      const data = { name: value.name.trim() }
      try {
        const saved = category
          ? await update.mutateAsync({ categoryId: category.id, data })
          : await create.mutateAsync({ data })
        void queryClient.invalidateQueries({
          queryKey: getListCategoriesQueryKey(),
        })
        toast.success(
          t(
            category ? "categories.toast.updated" : "categories.toast.created",
            { name: saved.name },
          ),
        )
        onDone()
      } catch (error) {
        if (errorCode(error) === "category_name_taken") {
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
                <FieldLabel htmlFor="category-name">
                  {t("categories.form.name")}
                </FieldLabel>
                <Input
                  id="category-name"
                  autoFocus
                  value={field.state.value}
                  placeholder={t("categories.form.namePlaceholder")}
                  aria-invalid={isInvalid}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" type="button" />}>
            {t("actions.cancel")}
          </DialogClose>
          <form.Subscribe selector={(state) => state.isSubmitting}>
            {(isSubmitting) => (
              <Button type="submit" disabled={isSubmitting}>
                {category ? t("actions.save") : t("actions.add")}
              </Button>
            )}
          </form.Subscribe>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}
