import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

import type { TaskRef, Workload } from "@/api/generated/model"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { formatDuration } from "@/lib/format"

import { AtRiskCount } from "./AtRiskCount"
import { undatedTasks } from "./planning"

/** The Datenstand line, since the plan is only as good as this: how many open tasks have
 *  no estimate and how many no due date, each opening the list of them, then the tasks
 *  at risk. */
export function DataQuality({ workload }: { workload: Workload }) {
  const { t } = useTranslation()
  const tasks = new Map(workload.tasks.map((task) => [task.id, task]))
  const undated = undatedTasks(workload).flatMap(({ taskId, minutes }) => {
    const task = tasks.get(taskId)
    return task ? [{ task, minutes }] : []
  })
  return (
    <p className="text-muted-foreground text-xs">
      {t("planning.dataQuality")}{" "}
      <TasksCount
        text={t("planning.unestimatedTasks", {
          count: workload.unestimated_tasks.length,
        })}
        title={t("planning.unestimatedList")}
        lines={workload.unestimated_tasks.map((task) => ({ task }))}
      />
      {" · "}
      <TasksCount
        text={t("planning.undatedTasks", { count: undated.length })}
        title={t("planning.undatedList")}
        lines={undated}
      />
      <AtRiskCount />
    </p>
  )
}

/** A count that opens the list of its tasks, with links to them (and their remaining
 *  hours, if given). Just the text when there are none. */
function TasksCount({
  text,
  title,
  lines,
}: {
  text: string
  title: string
  lines: { task: TaskRef; minutes?: number }[]
}) {
  if (lines.length === 0) return text
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="link"
            size="xs"
            className="text-foreground h-auto p-0 align-baseline text-xs font-normal"
          />
        }
      >
        {text}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <PopoverHeader>
          <PopoverTitle>{title}</PopoverTitle>
        </PopoverHeader>
        <ul className="-mx-1 flex max-h-80 flex-col gap-2 overflow-y-auto px-1">
          {lines.map(({ task, minutes }) => (
            <li key={task.id} className="flex items-start gap-2">
              <Link
                to="/tasks/$taskKey"
                params={{ taskKey: task.key }}
                className="flex min-w-0 flex-1 gap-1.5 hover:underline"
              >
                <span className="text-muted-foreground shrink-0 font-mono text-xs leading-5">
                  {task.key}
                </span>
                <span className="truncate">{task.title}</span>
              </Link>
              {minutes !== undefined && (
                <span className="font-mono text-xs leading-5">
                  {formatDuration(minutes)}
                </span>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
