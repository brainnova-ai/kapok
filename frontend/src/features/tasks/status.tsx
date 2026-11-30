import { cn } from "cn"
import type { TFunction } from "i18next"
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CirclePauseIcon,
  CircleSlashIcon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { TaskStatus } from "@/api/generated/model"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { fauliAnimations, fauliMotion } from "@/features/mascot/animations"
import { doneJustNow } from "@/features/mascot/done"

export const statuses = [
  TaskStatus.not_started,
  TaskStatus.in_progress,
  TaskStatus.paused,
  TaskStatus.done,
  TaskStatus.closed,
] as const

/** Not finished: what "open" lists ask the API for. */
export const openStatuses: TaskStatus[] = [
  TaskStatus.not_started,
  TaskStatus.in_progress,
  TaskStatus.paused,
]

/** Done and Closed both count as finished (e.g. for "hide finished" and subtask counts);
 *  Paused is still open. */
export function isOpen(status: TaskStatus): boolean {
  return (
    status === TaskStatus.not_started ||
    status === TaskStatus.in_progress ||
    status === TaskStatus.paused
  )
}

export function statusLabel(t: TFunction, status: TaskStatus): string {
  // Written out so i18next-cli sees every key.
  switch (status) {
    case TaskStatus.not_started:
      return t("tasks.status.not_started")
    case TaskStatus.in_progress:
      return t("tasks.status.in_progress")
    case TaskStatus.paused:
      return t("tasks.status.paused")
    case TaskStatus.done:
      return t("tasks.status.done")
    case TaskStatus.closed:
      return t("tasks.status.closed")
  }
}

const icons = {
  not_started: CircleDashedIcon,
  in_progress: CircleDotIcon,
  paused: CirclePauseIcon,
  done: CircleCheckIcon,
  closed: CircleSlashIcon,
} satisfies Record<TaskStatus, unknown>

// Written out so Tailwind sees every class.
const iconColor: Record<TaskStatus, string> = {
  not_started: "text-status-not-started",
  in_progress: "text-status-in-progress",
  paused: "text-status-paused",
  done: "text-status-done",
  closed: "text-status-closed",
}

// The dark: copies beat the select's own dark:bg-input/30.
const tint: Record<TaskStatus, string> = {
  not_started:
    "bg-status-not-started-bg dark:bg-status-not-started-bg dark:hover:bg-status-not-started-bg text-status-not-started",
  in_progress:
    "bg-status-in-progress-bg dark:bg-status-in-progress-bg dark:hover:bg-status-in-progress-bg text-status-in-progress",
  paused:
    "bg-status-paused-bg dark:bg-status-paused-bg dark:hover:bg-status-paused-bg text-status-paused",
  done: "bg-status-done-bg dark:bg-status-done-bg dark:hover:bg-status-done-bg text-status-done",
  closed:
    "bg-status-closed-bg dark:bg-status-closed-bg dark:hover:bg-status-closed-bg text-status-closed",
}

/** Every status has its own shape, so it never depends on color alone. With `taskId`,
 *  the done icon pops in (tick) when it shows up for that task just marked Done here. */
export function StatusIcon({
  status,
  taskId,
  className,
}: {
  status: TaskStatus
  taskId?: string
  className?: string
}) {
  const Icon = icons[status]
  const tick = useTick(status, taskId)
  return (
    <Icon
      aria-hidden
      className={cn(
        "size-4 shrink-0",
        iconColor[status],
        tick && fauliMotion,
        className,
      )}
      style={tick ? { animation: fauliAnimations.tick } : undefined}
    />
  )
}

/** Whether this icon became (or appeared as) Done right after a Done change made here;
 *  decided once per status, so later re-renders neither start nor repeat it. */
function useTick(status: TaskStatus, taskId: string | undefined): boolean {
  const decide = () =>
    status === TaskStatus.done && taskId !== undefined && doneJustNow(taskId)
  const [state, setState] = useState(() => ({ status, tick: decide() }))
  if (state.status !== status) {
    const next = { status, tick: decide() }
    setState(next)
    return next.tick
  }
  return state.tick
}

/**
 * Tinted in the status color. `badge` (lists): compact, the chevron appears on hover.
 * `field` (forms and the details panel): select size, chevron always visible.
 * `icon` (rows grouped by status): just the status icon, the label is in a tooltip.
 * `taskId` lets the icon tick when that task was just marked Done here.
 */
export function StatusSelect({
  value,
  taskId,
  onChange,
  disabled,
  variant = "badge",
  className,
  open,
  onOpenChange,
}: {
  value: TaskStatus
  taskId?: string
  onChange: (status: TaskStatus) => void
  disabled?: boolean
  variant?: "badge" | "field" | "icon"
  className?: string
  /** Controls the list's open state (e.g. the `s` shortcut); uncontrolled when left out. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const items = statuses.map((status) => ({
    value: status,
    label: statusLabel(t, status),
  }))
  const badge = variant === "badge"
  const iconOnly = variant === "icon"
  const label = t("tasks.statusOf", { status: statusLabel(t, value) })

  return (
    <Select
      items={items}
      value={value}
      disabled={disabled}
      open={open}
      onOpenChange={onOpenChange}
      onValueChange={(next) => {
        if (next && next !== value) onChange(next)
      }}
    >
      {iconOnly ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <SelectTrigger
                size="sm"
                aria-label={label}
                // The value slot is flex-1 and the sm size sets a height: both would unsquare the box.
                // shrink-0: next to a long title it would get narrower, moving the icon and
                // the title out of line with the other rows.
                className={cn(
                  "size-6 shrink-0 justify-center border-transparent bg-transparent p-0 hover:bg-muted data-[size=sm]:h-6 dark:bg-transparent dark:hover:bg-muted *:data-[slot=select-value]:flex-none [&>*:last-child]:hidden",
                  className,
                )}
              />
            }
          >
            <SelectValue>
              {(current: TaskStatus) => (
                <StatusIcon status={current} taskId={taskId} />
              )}
            </SelectValue>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ) : (
        <SelectTrigger
          size="sm"
          aria-label={t("tasks.fields.status")}
          className={cn(
            "border-transparent font-medium",
            tint[value],
            badge &&
              "h-6 gap-1.5 px-2 text-xs [&>*:last-child]:opacity-0 hover:[&>*:last-child]:opacity-60 focus-visible:[&>*:last-child]:opacity-60",
            className,
          )}
        >
          <SelectValue>
            {(current: TaskStatus) => (
              <>
                <StatusIcon
                  status={current}
                  taskId={taskId}
                  className={cn("text-current", badge && "size-3.5")}
                />
                {statusLabel(t, current)}
              </>
            )}
          </SelectValue>
        </SelectTrigger>
      )}
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            <StatusIcon status={item.value} />
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
