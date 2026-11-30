import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

import { errorCode, useApiErrorMessage } from "@/api/errors"
import type { MeRead } from "@/api/generated/model"
import {
  getGetMeQueryKey,
  useGetMe,
  useUpdateMe,
} from "@/api/generated/users/users"
import {
  updateMeBodyGithubLoginOneMax as LOGIN_MAX,
  updateMeBodyGithubLoginOneRegExp as LOGIN_PATTERN,
} from "@/api/generated/zod/users/users.zod"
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

/** The GitHub name, empty to remove it. */
export function githubFormSchema(t: TFunction) {
  return z.object({
    login: z
      .string()
      .trim()
      .max(LOGIN_MAX, t("github.form.loginInvalid"))
      .refine(
        (value) => value === "" || LOGIN_PATTERN.test(value),
        t("github.form.loginInvalid"),
      ),
  })
}

/** Your GitHub user name ("GitHub" in the user menu): pull requests you open or merge
 *  that name a task in their title or branch move it along in your name. */
export function GithubDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const me = useGetMe()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("github.form.title")}</DialogTitle>
          <DialogDescription>{t("github.form.description")}</DialogDescription>
        </DialogHeader>
        {/* Starts fresh each time it opens, with the saved name. */}
        {open && me.data && (
          <GithubForm me={me.data} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function GithubForm({ me, onDone }: { me: MeRead; onDone: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const updateMe = useUpdateMe()
  const form = useForm({
    defaultValues: { login: me.github_login ?? "" },
    validators: { onSubmit: githubFormSchema(t) },
    onSubmit: async ({ value, formApi }) => {
      const login = value.login.trim()
      try {
        await updateMe.mutateAsync({ data: { github_login: login || null } })
        void queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() })
        toast.success(
          login ? t("github.toast.saved") : t("github.toast.removed"),
        )
        onDone()
      } catch (error) {
        if (errorCode(error) === "users_github_login_taken") {
          formApi.setFieldMeta("login", (meta) => ({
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
        <form.Field name="login">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor={field.name}>
                  {t("github.form.login")}
                </FieldLabel>
                <Input
                  id={field.name}
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("github.form.loginPlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                />
                <FieldDescription>
                  {t("github.form.loginDescription")}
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
              {t("actions.save")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
