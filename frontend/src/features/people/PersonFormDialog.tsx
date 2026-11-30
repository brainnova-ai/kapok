import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { errorCode, useApiErrorMessage } from "@/api/errors"
import type { UserRead, UserRole } from "@/api/generated/model"
import {
  getGetMeQueryKey,
  getListUsersQueryKey,
  useCreateUser,
  useUpdateUser,
} from "@/api/generated/users/users"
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
import { useInstance } from "@/lib/instance"

import { personFormDefaults, personFormSchema } from "./personForm"

// Shown on the address field instead of a toast.
const EMAIL_ERRORS = new Set(["users_email_taken", "users_email_domain"])

interface PersonFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Edit this person; add someone new when undefined. */
  person?: UserRead
  /** Your own role can't be changed here (another admin can). */
  isSelf?: boolean
}

export function PersonFormDialog({
  open,
  onOpenChange,
  person,
  isSelf = false,
}: PersonFormDialogProps) {
  const { t } = useTranslation()
  const { signInDomain: domain } = useInstance()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {person ? t("people.form.editTitle") : t("people.form.createTitle")}
          </DialogTitle>
          {!person && (
            <DialogDescription>
              {domain === null
                ? t("people.form.createDescriptionAnyDomain")
                : t("people.form.createDescription", { domain })}
            </DialogDescription>
          )}
        </DialogHeader>
        {/* Keyed so the form starts fresh for each person and each time it opens. */}
        {open && (
          <PersonForm
            key={person?.id ?? "new"}
            person={person}
            isSelf={isSelf}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PersonForm({
  person,
  isSelf,
  onDone,
}: {
  person?: UserRead
  isSelf: boolean
  onDone: () => void
}) {
  const { t } = useTranslation()
  const { signInDomain: domain } = useInstance()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateUser()
  const update = useUpdateUser()
  const roles: { value: UserRole; label: string }[] = [
    { value: "member", label: t("people.role.member") },
    { value: "admin", label: t("people.role.admin") },
  ]

  const form = useForm({
    defaultValues: personFormDefaults(person),
    validators: { onSubmit: personFormSchema(t, { isNew: !person, domain }) },
    onSubmit: async ({ value, formApi }) => {
      const name = value.name.trim()
      try {
        const saved = person
          ? await update.mutateAsync({
              userId: person.id,
              // Your own role stays as it is (the backend refuses a change).
              data: isSelf ? { name } : { name, role: value.role },
            })
          : await create.mutateAsync({
              data: { email: value.email.trim(), name, role: value.role },
            })
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() }),
        ])
        toast.success(
          t(person ? "people.toast.updated" : "people.toast.created", {
            name: saved.name,
          }),
        )
        onDone()
      } catch (error) {
        const code = errorCode(error)
        if (code && EMAIL_ERRORS.has(code)) {
          // Show it on the field it belongs to.
          formApi.setFieldMeta("email", (meta) => ({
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
        <form.Field name="email">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor={field.name}>
                  {t("people.form.email")}
                </FieldLabel>
                <Input
                  id={field.name}
                  name={field.name}
                  type="email"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={
                    domain === null
                      ? t("people.form.emailPlaceholderAnyDomain")
                      : t("people.form.emailPlaceholder", { domain })
                  }
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  // The address is how Google sign-in finds the person: fixed once added.
                  disabled={Boolean(person)}
                  autoFocus={!person}
                />
                {person && (
                  <FieldDescription>
                    {t("people.form.emailFixed")}
                  </FieldDescription>
                )}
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
                <FieldLabel htmlFor={field.name}>
                  {t("people.form.name")}
                </FieldLabel>
                <Input
                  id={field.name}
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("people.form.namePlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  autoFocus={Boolean(person)}
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="role">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="person-role">
                {t("people.form.role")}
              </FieldLabel>
              <Select
                items={roles}
                value={field.state.value}
                onValueChange={(value) => {
                  if (value) field.handleChange(value)
                }}
                disabled={isSelf}
              >
                <SelectTrigger id="person-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((role) => (
                    <SelectItem key={role.value} value={role.value}>
                      {role.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>
                {isSelf
                  ? t("people.form.roleSelf")
                  : t("people.form.roleDescription")}
              </FieldDescription>
            </Field>
          )}
        </form.Field>
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {person ? t("actions.save") : t("actions.add")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
