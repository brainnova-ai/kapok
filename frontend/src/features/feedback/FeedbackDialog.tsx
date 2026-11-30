import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

import { useApiErrorMessage } from "@/api/errors"
import {
  getListFeedbackQueryKey,
  useCreateFeedback,
} from "@/api/generated/feedback/feedback"
import { useUploadFile } from "@/api/generated/files/files"
import type { FeedbackKind } from "@/api/generated/model"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

import {
  type FeedbackTarget,
  feedbackDescription,
  feedbackKinds,
  feedbackTitle,
  kindLabel,
} from "./target"

// Plenty for a note; long reports belong in the task's chat.
const TEXT_MAX = 5000

/** Writing the feedback on `target` (open while there is one). */
export function FeedbackDialog({
  target,
  onClose,
}: {
  target: FeedbackTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-feedback-ui>
        <DialogHeader>
          <DialogTitle>{t("feedback.dialog.title")}</DialogTitle>
          <DialogDescription>
            {target?.label
              ? t("feedback.dialog.aboutArea", {
                  area: target.label,
                  page: target.pageTitle ?? target.page,
                })
              : t("feedback.dialog.aboutPage", {
                  page: target?.pageTitle ?? target?.page ?? "",
                })}
          </DialogDescription>
        </DialogHeader>
        {target && <FeedbackForm target={target} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

/** The picture taken when the area was picked: undefined while it's drawn, null without
 *  one; with an address to show it. */
function useScreenshot(target: FeedbackTarget) {
  const [blob, setBlob] = useState<Blob | null | undefined>(
    target.screenshot ? undefined : null,
  )
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    let made: string | null = null
    void target.screenshot?.then((picture) => {
      if (!current) return
      setBlob(picture)
      if (picture) {
        made = URL.createObjectURL(picture)
        setUrl(made)
      }
    })
    return () => {
      current = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [target.screenshot])
  return { blob, url }
}

function FeedbackForm({
  target,
  onDone,
}: {
  target: FeedbackTarget
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const errorMessage = useApiErrorMessage()
  const create = useCreateFeedback()
  const upload = useUploadFile()
  const screenshot = useScreenshot(target)
  const [attach, setAttach] = useState(true)

  const form = useForm({
    defaultValues: { kind: "bug" as FeedbackKind, text: "" },
    validators: {
      onSubmit: z.object({
        kind: z.enum(["bug", "change", "question", "praise"]),
        text: z
          .string()
          .trim()
          .min(1, t("feedback.dialog.textRequired"))
          .max(TEXT_MAX, t("feedback.dialog.textTooLong", { max: TEXT_MAX })),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        let screenshotUrl: string | null = null
        if (attach && screenshot.blob) {
          const type = screenshot.blob.type === "image/jpeg" ? "jpg" : "png"
          const file = new File([screenshot.blob], `feedback.${type}`, {
            type: screenshot.blob.type,
          })
          screenshotUrl = (await upload.mutateAsync({ data: { file } })).url
        }
        const saved = await create.mutateAsync({
          data: {
            kind: value.kind,
            title: feedbackTitle(t, value.kind, value.text),
            description_md: feedbackDescription(
              t,
              value.kind,
              value.text,
              target,
              screenshotUrl,
            ),
            page_path: target.page,
            element_key: target.key,
            element_label: target.label,
          },
        })
        void queryClient.invalidateQueries({
          queryKey: getListFeedbackQueryKey(),
        })
        toast.success(t("feedback.toast.sent", { key: saved.task.key }), {
          action: {
            label: t("feedback.toast.open"),
            onClick: () =>
              void navigate({
                to: "/tasks/$taskKey",
                params: { taskKey: saved.task.key },
              }),
          },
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
        <form.Field name="kind">
          {(field) => (
            <Field>
              <FieldLabel>{t("feedback.dialog.kind")}</FieldLabel>
              <ToggleGroup
                variant="outline"
                size="sm"
                aria-label={t("feedback.dialog.kind")}
                value={[field.state.value]}
                onValueChange={(value) => {
                  const next = value[0] as FeedbackKind | undefined
                  if (next) field.handleChange(next)
                }}
                className="flex-wrap"
              >
                {feedbackKinds.map((kind) => (
                  <ToggleGroupItem key={kind} value={kind}>
                    {kindLabel(t, kind)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
          )}
        </form.Field>
        <form.Field name="text">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="feedback-text">
                  {t("feedback.dialog.text")}
                </FieldLabel>
                <Textarea
                  id="feedback-text"
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("feedback.dialog.textPlaceholder")}
                  aria-invalid={isInvalid}
                  rows={5}
                  autoFocus
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        {screenshot.blob !== null && (
          <Field>
            {screenshot.url ? (
              <img
                src={screenshot.url}
                alt={t("feedback.dialog.screenshotAlt")}
                className={
                  attach
                    ? "max-h-40 w-full rounded-md border object-contain"
                    : "max-h-40 w-full rounded-md border object-contain opacity-40"
                }
              />
            ) : (
              <Skeleton className="h-24 w-full" />
            )}
            <Field orientation="horizontal">
              <Checkbox
                id="feedback-screenshot"
                checked={attach}
                onCheckedChange={(checked) => setAttach(checked)}
              />
              <FieldLabel htmlFor="feedback-screenshot">
                {t("feedback.dialog.attachScreenshot")}
              </FieldLabel>
            </Field>
          </Field>
        )}
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {t("feedback.dialog.send")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
