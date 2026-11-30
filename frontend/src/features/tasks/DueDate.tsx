import { cn } from "cn"
import { CircleAlertIcon, ClockIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { TaskRead } from "@/api/generated/model"
import { formatDate, toIsoDate } from "@/lib/format"

import { isOpen } from "./status"

/** Overdue: an open task past its due date. Soon: an open task due today or tomorrow. */
export function dueState(task: TaskRead): "overdue" | "soon" | null {
  if (task.due_date === null || !isOpen(task.status)) return null
  const today = new Date()
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)
  if (task.due_date < toIsoDate(today)) return "overdue"
  if (task.due_date <= toIsoDate(tomorrow)) return "soon"
  return null
}

/** The same box for every state, so dates line up in a column whichever has the badge. */
const box =
  "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-xs"

/**
 * The due date. Open tasks past it are marked overdue, those due today or tomorrow as due
 * soon (orange); both with an icon and a screen-reader label, not color alone.
 */
export function DueDate({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  if (task.due_date === null) return null

  const state = dueState(task)
  if (state === "soon") {
    return (
      <span className={cn(box, "bg-cta/20 text-heading")}>
        <ClockIcon aria-hidden className="text-cta-hover size-3.5" />
        {formatDate(task.due_date)}
        <span className="sr-only">{t("tasks.dueSoon")}</span>
      </span>
    )
  }
  if (state !== "overdue") {
    return <span className={box}>{formatDate(task.due_date)}</span>
  }
  return (
    <span className={cn(box, "text-destructive")}>
      <CircleAlertIcon aria-hidden className="size-3.5" />
      {formatDate(task.due_date)}
      <span className="sr-only">{t("tasks.overdue")}</span>
    </span>
  )
}
