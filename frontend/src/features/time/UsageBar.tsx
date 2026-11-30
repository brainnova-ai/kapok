import { TriangleAlertIcon } from "lucide-react"

import type { ProjectColor } from "@/api/generated/model"
import { Progress } from "@/components/ui/progress"
import { progressColorClass } from "@/features/projects/color"
import { cn } from "@/lib/utils"

import { usageLevel, usagePercent } from "./usage"

/** Used vs. planned time (budget or estimate): a short text over a bar that turns
 *  orange from 80 % and red once the plan is exceeded, and an optional note below. */
export function UsageBar({
  used,
  planned,
  text,
  label,
  overLabel,
  color,
  note,
  className,
}: {
  used: number
  planned: number
  /** e.g. "2:15 h von 10:00 h" */
  text: string
  /** Names the bar for screen readers, e.g. "Budget". */
  label: string
  /** Names the warning icon shown when over. */
  overLabel: string
  /** The project's color while under 80 %; the primary color otherwise. */
  color?: ProjectColor
  /** Below the bar, e.g. the budget forecast (it brings its own styles). */
  note?: React.ReactNode
  className?: string
}) {
  const level = usageLevel(used, planned)
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <span
        className={cn(
          "flex items-center gap-1 font-mono text-xs",
          level === "over" && "text-destructive",
        )}
      >
        {level === "over" && (
          <TriangleAlertIcon className="size-3.5" aria-label={overLabel} />
        )}
        {text}
      </span>
      <Progress
        value={usagePercent(used, planned)}
        aria-label={label}
        className={cn(
          level === "over"
            ? "[&_[data-slot=progress-indicator]]:bg-destructive"
            : level === "near"
              ? "[&_[data-slot=progress-indicator]]:bg-cta"
              : color && progressColorClass[color],
        )}
      />
      {note}
    </div>
  )
}
