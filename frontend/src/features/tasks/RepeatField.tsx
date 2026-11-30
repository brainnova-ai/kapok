import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

import { type TaskRead, TaskRepeat } from "@/api/generated/model"
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { formatDate } from "@/lib/format"

import { useTaskMutations } from "./useTaskMutations"

const NEVER = "never"
type RepeatChoice = TaskRepeat | typeof NEVER

/** Weekly or monthly repetition (top-level tasks). Turning it on sets the due date to
 *  the end of the week or month; below it, when the next task appears. Once the series
 *  has moved on, the newer task holds the rule, so this only links to it. */
export function RepeatField({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const { updateTask } = useTaskMutations()
  if (task.parent !== null) return null

  if (task.repeat_next !== null) {
    return (
      <Field>
        <FieldTitle>{t("tasks.fields.repeat")}</FieldTitle>
        <FieldDescription>
          {t("tasks.repeat.continuedIn")}{" "}
          <Link
            to="/tasks/$taskKey"
            params={{ taskKey: task.repeat_next.key }}
            className="text-foreground underline"
          >
            {task.repeat_next.title}
          </Link>
        </FieldDescription>
      </Field>
    )
  }

  const items: { value: RepeatChoice; label: string }[] = [
    { value: NEVER, label: t("tasks.repeat.never") },
    { value: TaskRepeat.weekly, label: t("tasks.repeat.weekly") },
    { value: TaskRepeat.monthly, label: t("tasks.repeat.monthly") },
  ]
  const value: RepeatChoice = task.repeat ?? NEVER

  return (
    <Field>
      <FieldLabel htmlFor="repeat">{t("tasks.fields.repeat")}</FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next === null || next === value) return
          void updateTask(task.id, {
            repeat: next === NEVER ? null : next,
          })
        }}
      >
        <SelectTrigger id="repeat" size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <NextRepeat task={task} />
    </Field>
  )
}

/** When the next task appears. Nothing while there won't be one: no rule, or the series
 *  is paused because the task, its project or its customer is archived (the server
 *  leaves the date empty then). */
function NextRepeat({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  if (task.repeat === null || task.repeat_next_on === null) return null
  const date = formatDate(task.repeat_next_on)
  return (
    <FieldDescription>
      {task.repeat === TaskRepeat.weekly
        ? t("tasks.repeat.weeklyNext", { date })
        : t("tasks.repeat.monthlyNext", { date })}
    </FieldDescription>
  )
}
