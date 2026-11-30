import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  getListAttachmentsQueryKey,
  useAddFileLink,
} from "@/api/generated/files/files"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"

import { linkFormDefaults, linkFormSchema } from "./linkForm"

/** Adds a link (e.g. to a Google Drive file) to the project's files. The file stays
 *  where it is, with its access rights there. */
export function FileLinkDialog({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("files.link.title")}</DialogTitle>
          <DialogDescription>{t("files.link.description")}</DialogDescription>
        </DialogHeader>
        {open && (
          <LinkForm projectId={projectId} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function LinkForm({
  projectId,
  onDone,
}: {
  projectId: string
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const add = useAddFileLink()

  const form = useForm({
    defaultValues: linkFormDefaults,
    validators: { onSubmit: linkFormSchema(t) },
    onSubmit: async ({ value }) => {
      try {
        await add.mutateAsync({
          data: {
            project_id: projectId,
            url: value.url.trim(),
            name: value.name.trim(),
          },
        })
        void queryClient.invalidateQueries({
          queryKey: getListAttachmentsQueryKey(),
        })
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
        <form.Field name="url">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="link-url">
                  {t("files.link.url")}
                </FieldLabel>
                <Input
                  id="link-url"
                  type="url"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder="https://drive.google.com/…"
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  autoFocus
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="name">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="link-name">
                  {t("files.link.name")}
                </FieldLabel>
                <Input
                  id="link-name"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("files.link.namePlaceholder")}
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
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {t("files.link.add")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
