import { cn } from "cn"
import { useTranslation } from "react-i18next"

import { TaskStatus } from "@/api/generated/model"

// The Gantt chart's shapes, drawn by the bars and by the legend below the chart, so the two
// can't drift apart. Each takes its size from `className`.

// Written out so Tailwind sees every class. Open work stands out: in progress filled (with
// its progress), not started outlined, paused tinted; finished work steps back: done grey,
// closed hatched.
const pillColor: Record<TaskStatus, string> = {
  not_started: "border-status-not-started bg-card border-[1.5px]",
  // The faint edge keeps a bar with little progress visible on the dark ground.
  in_progress: "bg-status-in-progress-bg border-status-in-progress/40 border",
  paused: "bg-status-paused-bg border-status-paused border border-dashed",
  done: "bg-muted-foreground/35",
  closed: "hatched bg-status-closed/40",
}

/** A task's bar: a pill in its status colour. An in-progress one is filled as far as its
 *  `progress` goes (logged over estimated time), solid without one. */
export function TaskPill({
  status,
  progress,
  className,
}: {
  status: TaskStatus
  progress?: number
  className?: string
}) {
  return (
    <span
      className={cn(
        "relative block overflow-hidden rounded-full",
        pillColor[status],
        className,
      )}
    >
      {status === TaskStatus.in_progress && (
        <span
          data-progress={progress ?? 1}
          className="bg-status-in-progress absolute inset-y-0 left-0"
          style={{ width: `${(progress ?? 1) * 100}%` }}
        />
      )}
    </span>
  )
}

/** A parent's thin bar, filled by the share of its finished subtasks. */
export function SummaryLine({
  share,
  className,
}: {
  share: number
  className?: string
}) {
  return (
    <span
      className={cn(
        "bg-muted-foreground/20 relative block overflow-hidden rounded-full",
        className,
      )}
    >
      <span
        data-progress={share}
        className="bg-primary absolute inset-y-0 left-0"
        style={{ width: `${share * 100}%` }}
      />
    </span>
  )
}

/** The days an open task is past its due date. */
export function OverduePill({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-overdue
      className={cn(
        "border-destructive bg-destructive/15 block rounded-full border-[1.5px]",
        className,
      )}
      {...props}
    />
  )
}

const diamondColor: Record<TaskStatus, string> = {
  not_started: "bg-primary",
  in_progress: "bg-primary",
  paused: "bg-primary",
  done: "bg-muted-foreground/35",
  closed: "hatched bg-status-closed/40",
}

/** A milestone: a filled diamond, red once it's overdue. */
export function Diamond({
  status,
  overdue = false,
  className,
}: {
  status: TaskStatus
  overdue?: boolean
  className?: string
}) {
  return (
    <span
      className={cn(
        "block size-3 rotate-45 rounded-[2px]",
        overdue ? "bg-destructive" : diamondColor[status],
        className,
      )}
    />
  )
}

/** What the chart's shapes and colours mean, under the chart. */
export function GanttLegend() {
  const { t } = useTranslation()
  const pill = "h-2.5 w-6"
  const items = [
    {
      key: "inProgress",
      shape: (
        <TaskPill
          status={TaskStatus.in_progress}
          progress={0.6}
          className={pill}
        />
      ),
      label: t("tasks.gantt.legend.inProgress"),
    },
    {
      key: "notStarted",
      shape: <TaskPill status={TaskStatus.not_started} className={pill} />,
      label: t("tasks.gantt.legend.notStarted"),
    },
    {
      key: "done",
      shape: <TaskPill status={TaskStatus.done} className={pill} />,
      label: t("tasks.gantt.legend.done"),
    },
    {
      key: "overdue",
      shape: <OverduePill className={pill} />,
      label: t("tasks.gantt.legend.overdue"),
    },
    {
      key: "milestone",
      shape: (
        <Diamond status={TaskStatus.not_started} className="mx-0.5 size-2.5" />
      ),
      label: t("tasks.gantt.legend.milestone"),
    },
    {
      key: "today",
      shape: <span className="bg-gantt-today block h-3.5 w-3 rounded-sm" />,
      label: t("tasks.gantt.legend.today"),
    },
  ]
  return (
    <ul
      aria-label={t("tasks.gantt.legend.label")}
      className="text-muted-foreground flex flex-wrap items-center gap-x-5 gap-y-2 text-xs"
    >
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-2">
          <span aria-hidden className="flex">
            {item.shape}
          </span>
          {item.label}
        </li>
      ))}
    </ul>
  )
}
