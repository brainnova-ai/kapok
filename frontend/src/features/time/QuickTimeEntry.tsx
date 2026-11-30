import { useForm } from "@tanstack/react-form"
import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type { TaskRead } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { formatDuration } from "@/lib/format"
import { showOnRowHover } from "@/lib/rowHover"
import { cn } from "@/lib/utils"
import { BilledLockNotice, useBilledLock } from "./BilledLock"
import {
  timeEntryFormDefaults,
  timeEntryFormSchema,
  toTimeEntryCreate,
} from "./timeEntryForm"
import { useTimeEntryMutations } from "./useTimeMutations"

const stop = (event: React.SyntheticEvent) => event.stopPropagation()

/** Logged time (with subtasks) for lists, with a + button that opens a small form to
 *  log time on the task for today: duration and an optional note, like a new entry with the rest left
 *  at its defaults (today, me, the task's billable flag). */
export function QuickTimeEntry({
  task,
  display = "full",
}: {
  task: TaskRead
  /** `full`: the time and the + button. `hover`: the + button in front of the time, shown
   *  while the row (`group/row`) is hovered or focused, so the times stay in line with a
   *  right-aligned header. `button`: just that hover button, for rows that show the time
   *  themselves (the task page's subtasks). */
  display?: "full" | "hover" | "button"
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const logged = task.logged_total_minutes
  const estimate = task.estimate_total_minutes
  // The same text as the estimate's next to it, so the two read as one value.
  const summary =
    estimate === null
      ? t("time.quick.logged", { logged: formatDuration(logged) })
      : t("tasks.estimate.usage", {
          logged: formatDuration(logged),
          estimate: formatDuration(estimate),
        })

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only stops events from bubbling; the button inside is the interactive part
    <span
      className={cn(
        "inline-flex items-center justify-end gap-1",
        display === "hover" && "flex-row-reverse",
      )}
      onPointerDown={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onKeyDown={stop}
      onClick={stop}
    >
      {display !== "button" && (
        <Hint label={summary}>
          <span
            className={cn(
              "font-mono text-xs",
              logged === 0 ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {formatDuration(logged)}
          </span>
        </Hint>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <Hint label={t("time.quick.title")}>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                className={cn(
                  "text-muted-foreground",
                  display === "full" && "-mr-1",
                  display === "hover" && "-ml-1",
                  display !== "full" && showOnRowHover,
                )}
                aria-label={t("time.quick.title")}
              />
            }
          >
            <PlusIcon />
          </PopoverTrigger>
        </Hint>
        <PopoverContent className="w-72" align="end">
          {/* Mounted only while open, so every opening starts empty. */}
          {open && <QuickTimeForm task={task} onDone={() => setOpen(false)} />}
        </PopoverContent>
      </Popover>
    </span>
  )
}

function QuickTimeForm({
  task,
  onDone,
}: {
  task: TaskRead
  onDone: () => void
}) {
  const { t } = useTranslation()
  const { createEntry } = useTimeEntryMutations()
  const defaults = timeEntryFormDefaults({ task })
  // Logs for today: say right away if this month is invoiced for the customer.
  const lock = useBilledLock(task.id, defaults.workDate)
  const form = useForm({
    defaultValues: defaults,
    validators: { onSubmit: timeEntryFormSchema(t) },
    onSubmit: async ({ value }) => {
      const saved = await createEntry(toTimeEntryCreate(value))
      if (saved) {
        toast.success(t("time.toast.created", { key: saved.task.key }))
        onDone()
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
      <FieldGroup className="gap-3">
        <form.Field name="duration">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor={`quick-duration-${task.id}`}>
                  {t("time.quick.duration")}
                </FieldLabel>
                <Input
                  id={`quick-duration-${task.id}`}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("time.form.durationPlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  autoFocus
                  className="h-8 font-mono placeholder:font-sans"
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
                <FieldLabel htmlFor={`quick-note-${task.id}`}>
                  {t("time.form.note")}
                </FieldLabel>
                <Input
                  id={`quick-note-${task.id}`}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("time.form.notePlaceholder")}
                  aria-invalid={isInvalid}
                  className="h-8"
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <FieldDescription className="text-xs">
          {t("time.quick.description")}
        </FieldDescription>
        {lock && <BilledLockNotice lock={lock} />}
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button
              type="submit"
              size="sm"
              disabled={isSubmitting || Boolean(lock)}
            >
              {t("time.quick.submit")}
            </Button>
          )}
        </form.Subscribe>
      </FieldGroup>
    </form>
  )
}
