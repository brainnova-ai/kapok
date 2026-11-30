import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { useTranslation } from "react-i18next"

import type { TaskRead, TaskRef } from "@/api/generated/model"
import { useListTasks } from "@/api/generated/tasks/tasks"
import { TruncatedText } from "@/components/TruncatedText"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ProjectDot } from "@/features/projects/color"
import { BlockedIndicator } from "@/features/tasks/BlockedIndicator"
import { DatePicker } from "@/features/tasks/DatePicker"
import { dueState } from "@/features/tasks/DueDate"
import { EstimateMenu } from "@/features/tasks/EstimateEditor"
import { RepeatIndicator } from "@/features/tasks/RepeatIndicator"
import { openStatuses, StatusSelect } from "@/features/tasks/status"
import { useTaskMutations } from "@/features/tasks/useTaskMutations"

// As in My work: on a narrow table the project steps aside for the title.
const hideWhenNarrow = "@max-xl/unplannable:hidden"

/** The open tasks the day plan can't place, as a table like My work's, with what's
 *  missing editable in place: the estimate and the due date. Once both are there, the
 *  task leaves the list (the plan reloads with the change). */
export function UnplannableTasks({
  meId,
  tasks: refs,
}: {
  meId: string
  tasks: TaskRef[]
}) {
  const { t } = useTranslation()
  const { setStatus, updateTask } = useTaskMutations()
  // My open tasks, as My work loads them (one request for both).
  const mine = useListTasks({
    assignee_id: [meId],
    status: openStatuses,
  })
  if (mine.isPending) return <Skeleton className="h-24 w-full" />
  if (mine.isError) return null
  const byId = new Map(mine.data.map((task) => [task.id, task]))
  const tasks = refs
    .map((ref) => byId.get(ref.id))
    .filter((task): task is TaskRead => task !== undefined)

  return (
    <div className="@container/unplannable border-y">
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t("tasks.fields.title")}</TableHead>
            <TableHead className={cn("w-48", hideWhenNarrow)}>
              {t("tasks.fields.project")}
            </TableHead>
            <TableHead className="w-28 text-right">
              {t("tasks.columns.estimate")}
            </TableHead>
            <TableHead className="w-40">{t("tasks.fields.due")}</TableHead>
            <TableHead className="w-40 pr-4">
              {t("tasks.fields.status")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasks.map((task) => (
            <TableRow key={task.id}>
              <TableCell className="pl-4 font-medium">
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground shrink-0 font-mono text-xs font-normal">
                    {task.key}
                  </span>
                  {task.parent && (
                    <TruncatedText
                      text={`${task.parent.title} ›`}
                      className="text-muted-foreground max-w-1/2 shrink font-normal"
                    />
                  )}
                  <Link
                    to="/tasks/$taskKey"
                    params={{ taskKey: task.key }}
                    className="min-w-0 hover:underline"
                  >
                    <TruncatedText text={task.title} />
                  </Link>
                  <BlockedIndicator task={task} />
                  <RepeatIndicator task={task} />
                </div>
              </TableCell>
              <TableCell className={hideWhenNarrow}>
                <Link
                  to="/projects/$projectKey"
                  params={{ projectKey: task.project.key }}
                  className="flex min-w-0 items-center gap-2 hover:underline"
                >
                  <ProjectDot color={task.project.color} />
                  <TruncatedText text={task.project.name} />
                </Link>
              </TableCell>
              <TableCell className="text-right">
                <EstimateMenu
                  task={task}
                  parent={task.parent ? byId.get(task.parent.id) : undefined}
                />
              </TableCell>
              <TableCell>
                <DatePicker
                  label={t("tasks.fields.due")}
                  value={task.due_date}
                  tone={dueState(task)}
                  onChange={(due_date) =>
                    void updateTask(task.id, { due_date })
                  }
                />
              </TableCell>
              <TableCell className="pr-4">
                <StatusSelect
                  value={task.status}
                  taskId={task.id}
                  onChange={(status) => void setStatus(task, status)}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
