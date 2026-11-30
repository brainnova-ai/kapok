import { RepeatIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { type TaskRead, TaskRepeat } from "@/api/generated/model"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/** An icon for repeating tasks, naming the interval in a tooltip. Renders nothing for
 *  other tasks, including the earlier tasks of a series (only the newest one keeps the
 *  rule). */
export function RepeatIndicator({ task }: { task: Pick<TaskRead, "repeat"> }) {
  const { t } = useTranslation()
  if (task.repeat === null) return null
  const label =
    task.repeat === TaskRepeat.weekly
      ? t("tasks.repeat.weeklyLabel")
      : t("tasks.repeat.monthlyLabel")
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            className="text-muted-foreground inline-flex shrink-0"
          />
        }
      >
        <RepeatIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
