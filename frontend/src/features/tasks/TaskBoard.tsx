import type { Announcements, UniqueIdentifier } from "@dnd-kit/core"
import { keepPreviousData } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import {
  type ListTasksParams,
  type ProjectRead,
  type TaskRead,
  TaskStatus,
} from "@/api/generated/model"
import { useListTasks } from "@/api/generated/tasks/tasks"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanItem,
  KanbanOverlay,
} from "@/components/ui/kanban"
import { Skeleton } from "@/components/ui/skeleton"

import { AssigneeMenu } from "./Assignees"
import { BlockedIndicator } from "./BlockedIndicator"
import { BoardColumnEmpty } from "./BoardColumnEmpty"
import { DueDate } from "./DueDate"
import { RepeatIndicator } from "./RepeatIndicator"
import { RiskIndicator } from "./RiskIndicator"
import { StatusIcon, statuses, statusLabel } from "./status"
import { useTaskMutations } from "./useTaskMutations"

type Columns = Record<TaskStatus, TaskRead[]>

/** Fills the view's height; on narrow screens it grows wider than the view, which scrolls sideways. */
const boardFrame = "mx-auto h-full w-full max-w-6xl min-w-fit px-6 pb-6"
/** One row of five columns (one per status), never narrower than a readable card. */
const boardGrid =
  "grid h-full grid-cols-[repeat(5,minmax(13rem,1fr))] grid-rows-[minmax(0,1fr)] items-start gap-4"

function toColumns(tasks: TaskRead[]): Columns {
  const columns = Object.fromEntries(
    statuses.map((status) => [status, [] as TaskRead[]]),
  ) as Columns
  for (const task of tasks) columns[task.status].push(task)
  return columns
}

/** Where a card dropped between two neighbours goes: halfway between their positions. */
export function positionBetween(
  before: TaskRead | undefined,
  after: TaskRead | undefined,
  current: number,
): number {
  if (before && after) return (before.position + after.position) / 2
  if (before) return before.position + 1
  if (after) return after.position - 1
  return current
}

/** Top-level tasks as cards in one column per status; drag to change status or order.
 *  Closed cards are hidden until asked for, but the column still takes drops. */
export function TaskBoard({
  project,
  params,
}: {
  project: ProjectRead
  /** Assignee and due filters; the columns already split by status. */
  params: ListTasksParams
}) {
  const { t } = useTranslation()
  const { setStatus } = useTaskMutations()
  // Keeps the current cards on screen while a filter change loads, instead of a skeleton.
  const tasks = useListTasks(
    {
      ...params,
      project_id: project.id,
      top_level_only: true,
    },
    { query: { placeholderData: keepPreviousData } },
  )
  // Only set while a drag (and its save) is in flight: the board as the user arranged it.
  const [dragged, setDragged] = useState<Columns | null>(null)
  const latest = useRef<Columns | null>(null)
  const [showClosed, setShowClosed] = useState(false)

  if (tasks.isPending) {
    return (
      <div className={boardFrame}>
        <div className={boardGrid}>
          {statuses.map((status) => (
            <Skeleton key={status} className="h-40" />
          ))}
        </div>
      </div>
    )
  }
  if (tasks.isError) {
    return (
      <Empty className="mx-6 border">
        <EmptyHeader>
          <EmptyTitle>{t("tasks.loadError")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={() => void tasks.refetch()}>
            {t("actions.retry")}
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  const all = toColumns(tasks.data)
  const columns = dragged ?? (showClosed ? all : { ...all, closed: [] })
  const byId = new Map(tasks.data.map((task) => [task.id, task]))
  // Empty means nothing in it, hidden closed cards included. Fauli waits in the first one.
  const isEmpty = (status: TaskStatus) =>
    all[status].length === 0 && columns[status].length === 0
  const fauliColumn = statuses.find((status) => all[status].length === 0)

  async function persist(taskId: string) {
    const arranged = latest.current
    const original = byId.get(taskId)
    if (!arranged || !original) return setDragged(null)

    for (const status of statuses) {
      const column = arranged[status]
      const index = column.findIndex((task) => task.id === taskId)
      if (index === -1) continue
      // Neighbours as the server has them (their positions are unchanged).
      const neighbour = (at: number) => {
        const id = column[at]?.id
        return id === undefined ? undefined : byId.get(id)
      }
      const before = neighbour(index - 1)
      const after = neighbour(index + 1)
      const position = positionBetween(before, after, original.position)
      if (status !== original.status || position !== original.position) {
        await setStatus(original, status, { position })
      }
      break
    }
    setDragged(null)
  }

  // Screen reader announcements in the UI language (dnd-kit's defaults are English).
  const keyOf = (id: UniqueIdentifier) =>
    byId.get(String(id))?.key ?? String(id)
  const columnOf = (id: UniqueIdentifier): string => {
    const status =
      statuses.find((status) => status === id) ??
      statuses.find((status) => columns[status].some((task) => task.id === id))
    return status ? statusLabel(t, status) : ""
  }
  const accessibility = {
    screenReaderInstructions: { draggable: t("tasks.board.instructions") },
    announcements: {
      onDragStart: ({ active }) =>
        t("tasks.board.pickedUp", { key: keyOf(active.id) }),
      onDragOver: ({ active, over }) =>
        over
          ? t("tasks.board.over", {
              key: keyOf(active.id),
              column: columnOf(over.id),
            })
          : undefined,
      onDragEnd: ({ active, over }) =>
        over
          ? t("tasks.board.dropped", {
              key: keyOf(active.id),
              column: columnOf(over.id),
            })
          : t("tasks.board.cancelled", { key: keyOf(active.id) }),
      onDragCancel: ({ active }) =>
        t("tasks.board.cancelled", { key: keyOf(active.id) }),
    } satisfies Announcements,
  }

  return (
    <Kanban
      value={columns}
      accessibility={accessibility}
      onValueChange={(next) => {
        latest.current = next as Columns
        setDragged(next as Columns)
      }}
      getItemValue={(task) => task.id}
      onDragStart={() => {
        latest.current = columns
      }}
      onDragEnd={(event) => {
        const taskId = String(event.active.id)
        // The board applies a reorder within a column right after this callback,
        // so read the final arrangement on the next tick.
        setTimeout(() => void persist(taskId), 0)
      }}
      onDragCancel={() => setDragged(null)}
    >
      <div className={boardFrame}>
        <KanbanBoard className={boardGrid}>
          {statuses.map((status) => (
            <KanbanColumn
              key={status}
              value={status}
              // As tall as its cards (not the board), at most the board's height; the cards scroll.
              className="bg-muted flex h-auto max-h-full min-h-40 flex-col gap-2 rounded-xl p-2"
            >
              <div className="flex items-center gap-2 px-1 py-1 text-sm font-semibold">
                <StatusIcon status={status} />
                {statusLabel(t, status)}
                <span className="text-muted-foreground ml-auto font-mono text-xs font-normal">
                  {status === TaskStatus.closed && !showClosed && !dragged
                    ? all.closed.length
                    : columns[status].length}
                </span>
              </div>
              {status === TaskStatus.closed && all.closed.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => setShowClosed((current) => !current)}
                >
                  {showClosed
                    ? t("tasks.board.hideClosed")
                    : t("tasks.board.showClosed")}
                </Button>
              )}
              {/* Padded out again, so focus rings aren't clipped by the scroll area. */}
              <div className="-m-1 flex min-h-0 flex-col gap-2 overflow-y-auto p-1">
                {columns[status].map((task) => (
                  <KanbanItem key={task.id} value={task.id} asHandle>
                    <TaskCard task={task} />
                  </KanbanItem>
                ))}
              </div>
              {isEmpty(status) && (
                <BoardColumnEmpty
                  status={status}
                  withFauli={status === fauliColumn}
                />
              )}
            </KanbanColumn>
          ))}
        </KanbanBoard>
      </div>
      <KanbanOverlay>
        {({ value }) => {
          const task = byId.get(String(value))
          return task ? <TaskCard task={task} /> : null
        }}
      </KanbanOverlay>
    </Kanban>
  )
}

function TaskCard({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const { updateTask } = useTaskMutations()
  return (
    <Card className="gap-2 p-3 shadow-none">
      <Link
        to="/tasks/$taskKey"
        params={{ taskKey: task.key }}
        className="text-sm font-semibold hover:underline"
      >
        {task.title}
      </Link>
      <div className="flex items-center gap-3">
        <AssigneeMenu
          users={task.assignees}
          dueDate={task.due_date}
          onChange={(assignee_ids) => updateTask(task.id, { assignee_ids })}
        />
        <span className="ml-auto flex items-center gap-2">
          <BlockedIndicator task={task} />
          <RepeatIndicator task={task} />
          <RiskIndicator task={task} />
          <DueDate task={task} />
        </span>
        {task.subtask_count > 0 && (
          <Hint
            label={t("tasks.subtasksDone", {
              done: task.subtask_done_count,
              total: task.subtask_count,
            })}
          >
            <span className="text-muted-foreground font-mono text-xs">
              {task.subtask_done_count}/{task.subtask_count}
            </span>
          </Hint>
        )}
      </div>
    </Card>
  )
}
