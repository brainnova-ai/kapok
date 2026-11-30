import { CalendarClockIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { TaskRead } from "@/api/generated/model"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { riskText, useTaskRisk } from "@/features/planning/forecast"

import { isOpen } from "./status"

/** An orange icon for open tasks the forecast doesn't see done by their due date, with
 *  the expected finish in a tooltip. Renders nothing for other tasks (overdue ones are
 *  marked by their due date instead). */
export function RiskIndicator({
  task,
}: {
  task: Pick<TaskRead, "id" | "status">
}) {
  const { t } = useTranslation()
  const risk = useTaskRisk(task.id)
  if (!risk || !isOpen(task.status)) return null
  const label = riskText(risk, t)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            className="text-cta-hover inline-flex shrink-0"
          />
        }
      >
        <CalendarClockIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{label}</TooltipContent>
    </Tooltip>
  )
}
