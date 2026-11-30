import { useTranslation } from "react-i18next"

import type { ProjectRead } from "@/api/generated/model"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

import { type BudgetSummary, useBudgetSummary } from "./budgetSummary"

const ringColor: Record<BudgetSummary["level"], string> = {
  ok: "text-muted-foreground",
  warn: "text-cta",
  over: "text-destructive",
}

/** The budget next to the project's title: a small ring that fills up, grey while all is
 *  well (not the project's color: an orange project would look like a warning), orange
 *  from 80 % or when the pace uses it up soon, red once over. From orange on, the short
 *  text shows next to it, so the color is never the only signal; the tooltip always has
 *  the full numbers. Nothing for projects without a budget. */
export function ProjectBudget({ project }: { project: ProjectRead }) {
  const { t } = useTranslation()
  const summary = useBudgetSummary(project)
  if (!summary) return null
  const label = t("projects.signal", { text: summary.text })
  return (
    <Tooltip>
      <TooltipTrigger
        className="flex items-center gap-1.5 rounded-lg text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-label={t("projects.budget.ring", {
          percent: summary.percent,
          text: summary.text,
        })}
      >
        <BudgetRing
          percent={Math.min(100, summary.percent)}
          className={ringColor[summary.level]}
        />
        {summary.level !== "ok" && <span>{summary.text}</span>}
      </TooltipTrigger>
      <TooltipContent className="flex max-w-80 flex-col items-start gap-0.5">
        <span className="font-medium">{label}</span>
        {summary.details.map((detail) => (
          <span key={detail}>{detail}</span>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

const RADIUS = 6
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** A ring filled clockwise from the top, `percent` of the way; in the text color. */
function BudgetRing({
  percent,
  className,
}: {
  percent: number
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      className={cn("size-4 shrink-0 -rotate-90", className)}
    >
      <circle
        cx="8"
        cy="8"
        r={RADIUS}
        fill="none"
        strokeWidth="2.5"
        className="stroke-muted"
      />
      <circle
        cx="8"
        cy="8"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - percent / 100)}
      />
    </svg>
  )
}
