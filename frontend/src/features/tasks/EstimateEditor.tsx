import { PencilIcon } from "lucide-react"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type { TaskRead } from "@/api/generated/model"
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
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { formatDuration, formatDurationInput } from "@/lib/format"
import { showOnRowHover } from "@/lib/rowHover"
import { cn } from "@/lib/utils"

import {
  checkEstimate,
  type EstimateProblem,
  parentEstimateLeft,
} from "./estimate"
import { useTaskMutations } from "./useTaskMutations"

/** Checks a typed duration and saves it as the task's own estimate if it changed. A
 *  top-level task's estimate is usually what was sold, so changing one asks first
 *  (render `dialog`). `onReset` runs when the typed value isn't kept: the change was
 *  declined or saving it failed. `save` returns false (and sets `error`) when the text
 *  isn't a valid estimate; `leave`, for leaving the field, drops such a text instead (see
 *  there). `parent`: a subtask's parent, to check the subtasks stay within its estimate. */
export function useEstimateSave(
  task: TaskRead,
  { parent, onReset }: { parent?: TaskRead; onReset?: () => void } = {},
) {
  const { updateTask } = useTaskMutations()
  const problemText = useEstimateProblemText(task)
  const [error, setError] = useState<EstimateProblem | null>(null)
  // Keeps both values after closing, so the dialog doesn't change while it fades out
  // (the saved task already has the new estimate by then).
  const [pending, setPending] = useState<{
    from: number | null
    minutes: number | null
    open: boolean
  }>({ from: null, minutes: null, open: false })

  const store = async (minutes: number | null) => {
    const saved = await updateTask(task.id, { estimate_minutes: minutes })
    if (!saved) onReset?.()
  }

  const save = (text: string): boolean => {
    const checked = checkEstimate(task, text, parent)
    if ("error" in checked) {
      setError(checked.error)
      return false
    }
    setError(null)
    if (checked.confirm)
      setPending({
        from: task.estimate_minutes,
        minutes: checked.minutes,
        open: true,
      })
    else if (checked.changed) void store(checked.minutes)
    return true
  }

  /** Saves like `save` when the field is left (a click outside), but a text that can't be
   *  saved goes back to the saved estimate (`onReset`): its problem is toasted unless the
   *  field already showed it. False if the text was dropped. */
  const leave = (text: string): boolean => {
    const checked = checkEstimate(task, text, parent)
    if (!("error" in checked)) return save(text)
    if (checked.error !== error) toast.error(problemText(checked.error))
    setError(null)
    onReset?.()
    return false
  }

  const close = () => setPending({ ...pending, open: false })
  const dialog = (
    <EstimateChangeDialog
      task={task}
      open={pending.open}
      from={pending.from}
      minutes={pending.minutes}
      onConfirm={() => {
        void store(pending.minutes)
        close()
      }}
      onCancel={() => {
        close()
        onReset?.()
      }}
    />
  )
  return { error, setError, save, leave, dialog }
}

/** Asks before a top-level task's estimate changes: it's usually what was calculated
 *  and sold, and the project's profitability is measured against it. `from`: the
 *  estimate before, `minutes`: the new one (null clears it). */
function EstimateChangeDialog({
  task,
  open,
  from: before,
  minutes,
  onConfirm,
  onCancel,
}: {
  task: TaskRead
  open: boolean
  from: number | null
  minutes: number | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const from = formatDuration(before ?? 0)
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("tasks.estimateConfirm.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("tasks.estimateConfirm.description", { title: task.title })}
          </AlertDialogDescription>
          <p className="font-mono text-sm">
            {minutes === null
              ? t("tasks.estimateConfirm.cleared", { from })
              : t("tasks.estimateConfirm.change", {
                  from,
                  to: formatDuration(minutes),
                })}
          </p>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {t("tasks.estimate.change")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Why a typed estimate can't be saved, as a sentence. */
function useEstimateProblemText(task: TaskRead) {
  const { t } = useTranslation()
  return (problem: EstimateProblem): string => {
    switch (problem) {
      case "invalid":
        return t("tasks.estimate.invalid")
      case "tooLarge":
        return t("tasks.estimate.tooLarge")
      case "belowSubtasks":
        return t("tasks.estimate.belowSubtasks", {
          value: formatDuration(task.subtask_estimate_minutes),
        })
      case "overParent":
        return t("errors.task_estimate_over_parent")
    }
  }
}

export function EstimateError({
  task,
  error,
}: {
  task: TaskRead
  error: EstimateProblem | null
}) {
  const problemText = useEstimateProblemText(task)
  return error === null ? null : <FieldError>{problemText(error)}</FieldError>
}

/** How the task's estimate relates to its subtasks': how much of it they take, or
 *  (without its own) that the total is theirs. For a subtask, how much of its parent's
 *  is still free, when the parent is at hand. */
export function SubtaskEstimateNote({
  task,
  parent,
}: {
  task: TaskRead
  parent?: TaskRead
}) {
  const { t } = useTranslation()
  const left = parent ? parentEstimateLeft(parent) : null
  const subtasks = task.subtask_estimate_minutes
  let text: string | null = null
  if (left !== null && left < 0)
    text = t("tasks.estimate.parentOver", { value: formatDuration(-left) })
  else if (left !== null)
    text = t("tasks.estimate.parentLeft", { value: formatDuration(left) })
  else if (subtasks > 0 && task.estimate_minutes !== null) {
    const rest = task.estimate_minutes - subtasks
    text =
      rest < 0
        ? t("tasks.estimate.splitOverEstimate", {
            subtasks: formatDuration(subtasks),
            over: formatDuration(-rest),
          })
        : t("tasks.estimate.splitToSubtasks", {
            subtasks: formatDuration(subtasks),
            rest: formatDuration(rest),
          })
  } else if (subtasks > 0)
    text = t("tasks.estimate.fromSubtasks", {
      subtasks: formatDuration(subtasks),
    })
  if (text === null) return null
  return (
    <FieldDescription className="font-mono text-xs">{text}</FieldDescription>
  )
}

const stop = (event: React.SyntheticEvent) => event.stopPropagation()

/** The estimate (with subtasks) for lists, red once more time is logged, with a pencil
 *  button that opens a small field to change the task's own estimate: Enter saves (or shows
 *  why it can't), clicking outside saves or drops what can't be saved, Escape discards.
 *  `parent`: a subtask's parent, to show and check what's left of its estimate. */
export function EstimateMenu({
  task,
  parent,
  display = "full",
}: {
  task: TaskRead
  parent?: TaskRead
  /** `full`: the estimate ("–" without one) and the pencil. `hover`: the pencil in front
   *  of the estimate (nothing without one), shown while the row (`group/row`) is hovered
   *  or focused, so the estimates stay in line with a right-aligned header. `button`:
   *  just that hover pencil, for rows that show the estimate themselves (the task page's
   *  subtasks). */
  display?: "full" | "hover" | "button"
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { error, setError, save, leave, dialog } = useEstimateSave(task, {
    parent,
  })
  const input = useRef<HTMLInputElement>(null)
  const discard = useRef(false)

  const estimate = task.estimate_total_minutes
  const logged = task.logged_total_minutes
  const over = estimate !== null && logged > estimate
  const summary =
    estimate === null
      ? undefined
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
              over ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {estimate === null
              ? display === "full" && "–"
              : formatDuration(estimate)}
          </span>
        </Hint>
      )}
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next && !discard.current && input.current) {
            leave(input.current.value)
          }
          discard.current = false
          if (!next) setError(null)
          setOpen(next)
        }}
      >
        <Hint label={t("tasks.estimate.change")}>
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
                aria-label={t("tasks.estimate.change")}
              />
            }
          >
            <PencilIcon />
          </PopoverTrigger>
        </Hint>
        <PopoverContent className="w-56" align="end">
          <Field data-invalid={error !== null || undefined}>
            <FieldLabel htmlFor={`estimate-${task.id}`}>
              {t("tasks.fields.estimate")}
            </FieldLabel>
            <Input
              ref={input}
              id={`estimate-${task.id}`}
              autoFocus
              defaultValue={formatDurationInput(task.estimate_minutes)}
              placeholder={t("tasks.estimate.placeholder")}
              aria-invalid={error !== null || undefined}
              className="h-8"
              onKeyDown={(event) => {
                if (event.key === "Enter" && save(event.currentTarget.value)) {
                  discard.current = true // already saved
                  setOpen(false)
                }
                if (event.key === "Escape") discard.current = true
              }}
            />
            <EstimateError task={task} error={error} />
            <SubtaskEstimateNote task={task} parent={parent} />
          </Field>
        </PopoverContent>
      </Popover>
      {dialog}
    </span>
  )
}
