import { OctagonMinusIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { TaskRead } from "@/api/generated/model"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

import { openBlockers } from "./blockers"

/** An icon for open tasks with an open blocker, naming the blockers in a tooltip. Renders
 *  nothing once every blocker is done or closed, or the task itself is. */
export function BlockedIndicator({
  task,
}: {
  task: Pick<TaskRead, "status" | "blocked_by">
}) {
  const { t } = useTranslation()
  const open = openBlockers(task)
  if (open.length === 0) return null
  const keys = open.map((blocker) => blocker.key).join(", ")
  const label = t("tasks.dependencies.blockedByKeys", { keys })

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
        <OctagonMinusIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent className="flex max-w-64 flex-col items-start gap-0.5">
        <span className="font-medium">{t("tasks.dependencies.blocked")}</span>
        {open.map((blocker) => (
          <span key={blocker.id}>
            {blocker.key} {blocker.title}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}
