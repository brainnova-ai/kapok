import { keepPreviousData } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ListTodoIcon,
  PlusIcon,
} from "lucide-react"
import { Fragment, useState } from "react"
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { QuickTimeEntry } from "@/features/time/QuickTimeEntry"

import { ArchiveTaskButton } from "./ArchiveTaskButton"
import { AssigneeMenu } from "./Assignees"
import { BlockedIndicator } from "./BlockedIndicator"
import { BulkEditBar } from "./BulkEditBar"
import { DueDate } from "./DueDate"
import { EstimateMenu } from "./EstimateEditor"
import { RepeatIndicator } from "./RepeatIndicator"
import { RiskIndicator } from "./RiskIndicator"
import {
  SelectAllCheckbox,
  SelectTaskCheckbox,
  type TaskSelection,
  taskRowProps,
  useTaskSelection,
} from "./selection"
import { isOpen, StatusIcon, StatusSelect, statusLabel } from "./status"
import { useTaskMutations } from "./useTaskMutations"

/** The list's groups, in the order they're shown: what's being worked on first. */
export const listGroups = [
  TaskStatus.in_progress,
  TaskStatus.not_started,
  TaskStatus.paused,
  TaskStatus.done,
  TaskStatus.closed,
] as const

/** Finished groups start collapsed, unless a status filter asks for them. */
export function groupOpenByDefault(
  status: TaskStatus,
  statusFiltered: boolean,
): boolean {
  return statusFiltered || isOpen(status)
}

function isGroupOpen(
  status: TaskStatus,
  statusFiltered: boolean,
  toggledGroups: ReadonlySet<TaskStatus>,
): boolean {
  return (
    groupOpenByDefault(status, statusFiltered) !== toggledGroups.has(status)
  )
}

/** An expanded task's subtasks as the list shows them: the open ones, and the finished
 *  ones folded away behind a row while the task itself is still open (unless shown). */
export function splitSubtasks(
  parent: TaskRead,
  subtasks: TaskRead[],
  finishedShown: boolean,
): { shown: TaskRead[]; folded: TaskRead[] } {
  if (!isOpen(parent.status) || finishedShown)
    return { shown: subtasks, folded: [] }
  return {
    shown: subtasks.filter((subtask) => isOpen(subtask.status)),
    folded: subtasks.filter((subtask) => !isOpen(subtask.status)),
  }
}

/** The tasks the list renders as rows: those in open groups, with the subtasks of expanded
 *  parents (finished ones only where shown). Mirrors the render below, for the selection. */
export function shownTasks(
  tasks: TaskRead[],
  {
    flat,
    statusFiltered,
    toggledGroups,
    expanded,
    finishedShown = new Set(),
  }: {
    flat: boolean
    statusFiltered: boolean
    toggledGroups: ReadonlySet<TaskStatus>
    expanded: ReadonlySet<string>
    finishedShown?: ReadonlySet<string>
  },
): TaskRead[] {
  const shown = new Map<string, TaskRead>()
  for (const status of listGroups) {
    if (!isGroupOpen(status, statusFiltered, toggledGroups)) continue
    for (const task of tasks) {
      if (task.status !== status || (!flat && task.parent !== null)) continue
      shown.set(task.id, task)
      if (!expanded.has(task.id)) continue
      const subtasks = tasks.filter((subtask) => subtask.parent?.id === task.id)
      const { shown: rows } = splitSubtasks(
        task,
        subtasks,
        finishedShown.has(task.id),
      )
      for (const subtask of rows) shown.set(subtask.id, subtask)
    }
  }
  return [...shown.values()]
}

/** All tasks of a project grouped by status, in manual order within a group, subtasks folded
 *  under their parent (whatever their own status). While filters are active, matching tasks are
 *  listed flat under their own status: a matching subtask's parent may not match itself. */
export function TaskList({
  project,
  params = {},
  filtered = false,
}: {
  project: ProjectRead
  params?: ListTasksParams
  filtered?: boolean
}) {
  const { t } = useTranslation()
  // Keeps the current rows on screen while a filter change loads, instead of a skeleton.
  const tasks = useListTasks(
    { ...params, project_id: project.id },
    { query: { placeholderData: keepPreviousData } },
  )
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  // Open tasks whose finished subtasks are shown too (they're folded away by default).
  const [finishedShown, setFinishedShown] = useState<ReadonlySet<string>>(
    new Set(),
  )
  // Groups the user opened or closed, against their default.
  const [toggledGroups, setToggledGroups] = useState<ReadonlySet<TaskStatus>>(
    new Set(),
  )
  // The parent whose inline "new subtask" row is open.
  const [addingTo, setAddingTo] = useState<string | null>(null)
  // Whether the rows on screen are filtered. While the rows for a new filter load, the previous
  // rows stay, so the layout (flat or nested) follows them rather than the new filter.
  const [flat, setFlat] = useState(filtered)
  if (!tasks.isPlaceholderData && flat !== filtered) setFlat(filtered)
  // Only the rows on screen can be selected: not those in collapsed groups or subtasks.
  const selection = useTaskSelection(
    tasks.isError || !tasks.data
      ? []
      : shownTasks(tasks.data, {
          flat,
          statusFiltered: params.status !== undefined,
          toggledGroups,
          expanded,
          finishedShown,
        }),
  )

  // Only the rows are placeholders, so the table doesn't jump when they arrive.
  if (tasks.isPending) {
    return (
      <div className="@container/tasks border-y">
        <Table className="table-fixed">
          <TaskTableHeader />
          <TableBody>
            {[0, 1, 2].map((row) => (
              <TableRow key={row} className="hover:bg-transparent">
                <TableCell colSpan={9}>
                  <Skeleton className="h-7 w-full" />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <QuickAddTask projectId={project.id} />
      </div>
    )
  }

  if (tasks.isError) {
    return (
      <Empty className="border">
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

  const topLevel = flat
    ? tasks.data
    : tasks.data.filter((task) => task.parent === null)
  const subtasksOf = (parentId: string) =>
    tasks.data.filter((task) => task.parent?.id === parentId)
  const statusFiltered = params.status !== undefined

  function addSubtask(taskId: string) {
    setExpanded((current) => new Set(current).add(taskId))
    setAddingTo(taskId)
  }

  function toggle(taskId: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  function toggleFinished(taskId: string) {
    setFinishedShown((current) => {
      const next = new Set(current)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  function toggleGroup(status: TaskStatus) {
    setToggledGroups((current) => {
      const next = new Set(current)
      if (next.has(status)) next.delete(status)
      else next.add(status)
      return next
    })
  }

  if (topLevel.length === 0) {
    return (
      <div className="border-y">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ListTodoIcon />
            </EmptyMedia>
            <EmptyTitle>
              {flat ? t("tasks.noMatches.title") : t("tasks.empty.title")}
            </EmptyTitle>
            <EmptyDescription>
              {flat
                ? t("tasks.noMatches.description")
                : t("tasks.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
        <QuickAddTask projectId={project.id} />
      </div>
    )
  }

  const groups = listGroups
    .map((status) => ({
      status,
      tasks: topLevel.filter((task) => task.status === status),
    }))
    // Unfiltered, "Not started" always shows: new tasks are added at its end.
    .filter(
      (group) =>
        group.tasks.length > 0 ||
        (!flat && group.status === TaskStatus.not_started),
    )
  const addsInGroup = groups.some(
    (group) => group.status === TaskStatus.not_started,
  )

  return (
    // The tables mustn't be scroll containers of their own, or their headers can't stick.
    <div
      className={cn(
        "flex flex-col gap-4 **:data-[slot=table-container]:overflow-visible",
        // Room for the bulk edit bar, so it doesn't cover the last rows.
        selection.selected.length > 0 && "pb-16",
      )}
    >
      {groups.map((group) => {
        const open = isGroupOpen(group.status, statusFiltered, toggledGroups)
        return (
          <Collapsible
            key={group.status}
            open={open}
            onOpenChange={() => toggleGroup(group.status)}
            className="flex flex-col gap-1"
          >
            {/* Sticks while its group scrolls by, with the column header below it. */}
            <h2 className="bg-background sticky top-0 z-20 flex h-9 items-center">
              <CollapsibleTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    // A disclosure, not a menu: no "open" background.
                    className="-ml-2 text-base font-semibold aria-expanded:bg-transparent aria-expanded:hover:bg-muted"
                  />
                }
              >
                {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                <StatusIcon status={group.status} />
                {statusLabel(t, group.status)}
                <span className="text-muted-foreground font-mono text-xs font-normal">
                  {group.tasks.length}
                </span>
              </CollapsibleTrigger>
            </h2>
            <CollapsibleContent className="@container/tasks border-y">
              {group.tasks.length > 0 && (
                // Fixed layout, so the columns line up across the groups.
                <Table className="table-fixed">
                  <TaskTableHeader
                    selectAll={
                      <SelectAllCheckbox
                        tasks={group.tasks}
                        selection={selection}
                        label={t("tasks.bulk.selectGroup", {
                          group: statusLabel(t, group.status),
                        })}
                      />
                    }
                  />
                  <TableBody>
                    {group.tasks.map((task) => {
                      const isExpanded = expanded.has(task.id)
                      const showsFinished = finishedShown.has(task.id)
                      const subtasks = isExpanded
                        ? splitSubtasks(
                            task,
                            subtasksOf(task.id),
                            showsFinished,
                          )
                        : { shown: [], folded: [] }
                      // Counted on the full list, so the row stays to fold them away again.
                      const finishedCount = isExpanded
                        ? splitSubtasks(task, subtasksOf(task.id), false).folded
                            .length
                        : 0
                      return (
                        <Fragment key={task.id}>
                          <TaskRow
                            task={task}
                            selection={selection}
                            onAddSubtask={
                              flat || task.parent !== null
                                ? undefined
                                : () => addSubtask(task.id)
                            }
                            expander={
                              !flat && task.subtask_count > 0 ? (
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-expanded={isExpanded}
                                  aria-label={t(
                                    isExpanded
                                      ? "tasks.collapseSubtasks"
                                      : "tasks.expandSubtasks",
                                    { title: task.title },
                                  )}
                                  onClick={() => toggle(task.id)}
                                >
                                  {isExpanded ? (
                                    <ChevronDownIcon />
                                  ) : (
                                    <ChevronRightIcon />
                                  )}
                                </Button>
                              ) : null
                            }
                          />
                          {subtasks.shown.map((subtask) => (
                            <TaskRow
                              key={subtask.id}
                              task={subtask}
                              selection={selection}
                              parent={task}
                            />
                          ))}
                          {finishedCount > 0 && (
                            <TableRow className="hover:bg-transparent">
                              <TableCell colSpan={2} />
                              <TableCell colSpan={7} className="py-0 pl-3">
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  className="text-muted-foreground -ml-2"
                                  aria-expanded={showsFinished}
                                  onClick={() => toggleFinished(task.id)}
                                >
                                  {showsFinished ? (
                                    <ChevronDownIcon />
                                  ) : (
                                    <ChevronRightIcon />
                                  )}
                                  {showsFinished
                                    ? t("tasks.finishedSubtasks.hide")
                                    : t("tasks.finishedSubtasks.show", {
                                        count: finishedCount,
                                      })}
                                </Button>
                              </TableCell>
                            </TableRow>
                          )}
                          {addingTo === task.id && (
                            <TableRow className="hover:bg-transparent">
                              <TableCell colSpan={2} />
                              <TableCell colSpan={7} className="py-0 pl-3">
                                <QuickAddTask
                                  projectId={project.id}
                                  parentId={task.id}
                                  onClose={() => setAddingTo(null)}
                                  className="border-0 px-0 py-1"
                                />
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      )
                    })}
                  </TableBody>
                </Table>
              )}
              {group.status === TaskStatus.not_started && (
                <QuickAddTask
                  projectId={project.id}
                  className={group.tasks.length === 0 ? "border-t-0" : ""}
                />
              )}
            </CollapsibleContent>
          </Collapsible>
        )
      })}
      {!addsInGroup && (
        <div className="border-y">
          <QuickAddTask projectId={project.id} className="border-t-0" />
        </div>
      )}
      <BulkEditBar selection={selection} />
    </div>
  )
}

// The columns have fixed widths, so on a narrow list (a small window, or the sidebar open)
// the less important ones step aside to leave the title room. The breakpoints are the
// table's own width (`@container/tasks` around it), not the window's. Such a column
// shrinks to nothing instead of leaving the table, so the rows that span several columns
// (the skeleton, a new subtask) still line up.
const hideWhenNarrow = {
  // Estimate and subtask count.
  details: "@max-4xl/tasks:invisible @max-4xl/tasks:w-0 @max-4xl/tasks:p-0",
  // Time. (The archive button stays: on a phone it's always shown, see ArchiveTaskButton.)
  time: "@max-2xl/tasks:invisible @max-2xl/tasks:w-0 @max-2xl/tasks:p-0",
  due: "@max-lg/tasks:invisible @max-lg/tasks:w-0 @max-lg/tasks:p-0",
}

function TaskTableHeader({ selectAll }: { selectAll?: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    // Sticks below the group heading (h-9). A shadow instead of the row's border,
    // which would stay behind in a collapsed-border table.
    <TableHeader className="bg-background sticky top-9 z-10 shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
      <TableRow>
        <TableHead className="w-8 pl-3">{selectAll}</TableHead>
        <TableHead className="w-10" />
        <TableHead>{t("tasks.fields.title")}</TableHead>
        {/* Narrower on a phone, where the title needs the room. */}
        <TableHead className="w-32 @max-lg/tasks:w-20">
          {t("tasks.fields.assignees")}
        </TableHead>
        {/* Right-aligned, so the overdue icon doesn't push its date out of line; the
            extra padding matches the date's box (DueDate). */}
        <TableHead className={cn("w-32 pr-3.5 text-right", hideWhenNarrow.due)}>
          {t("tasks.fields.due")}
        </TableHead>
        <TableHead className={cn("w-24 text-right", hideWhenNarrow.time)}>
          {t("tasks.columns.time")}
        </TableHead>
        <TableHead className={cn("w-24 text-right", hideWhenNarrow.details)}>
          {t("tasks.columns.estimate")}
        </TableHead>
        <TableHead className={cn("w-24 text-right", hideWhenNarrow.details)}>
          {t("tasks.fields.subtasks")}
        </TableHead>
        {/* Archive, at the row's end, away from the title's "+". */}
        <TableHead className="w-10" />
      </TableRow>
    </TableHeader>
  )
}

function TaskRow({
  task,
  selection,
  expander,
  onAddSubtask,
  parent,
}: {
  task: TaskRead
  selection: TaskSelection
  expander?: React.ReactNode
  /** Shows a "+" on hover that opens an inline row for a new subtask. */
  onAddSubtask?: () => void
  /** Set for a subtask row under its parent. */
  parent?: TaskRead
}) {
  const isSubtask = parent !== undefined
  const { t } = useTranslation()
  const { updateTask, setStatus } = useTaskMutations()

  const rowProps = taskRowProps(task, selection)
  return (
    <TableRow {...rowProps} className={cn("group/row", rowProps.className)}>
      <TableCell className="pl-3">
        <SelectTaskCheckbox task={task} selection={selection} />
      </TableCell>
      <TableCell className="pl-2">{expander}</TableCell>
      <TableCell className={isSubtask ? "pl-6" : "font-medium"}>
        {/* A long title ends in "…" instead of running into the next column. */}
        <div className="flex items-center gap-2">
          <StatusSelect
            variant="icon"
            value={task.status}
            taskId={task.id}
            onChange={(status) => void setStatus(task, status)}
          />
          {task.parent && !isSubtask && (
            <span className="text-muted-foreground truncate font-normal">
              {task.parent.title} ›
            </span>
          )}
          <Hint label={task.title} whenCut>
            <Link
              to="/tasks/$taskKey"
              params={{ taskKey: task.key }}
              className="truncate hover:underline"
            >
              {task.title}
            </Link>
          </Hint>
          <BlockedIndicator task={task} />
          <RepeatIndicator task={task} />
          <RiskIndicator task={task} />
          {onAddSubtask && (
            <Hint label={t("tasks.addSubtask", { title: task.title })}>
              <Button
                variant="ghost"
                size="icon-xs"
                className="text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                aria-label={t("tasks.addSubtask", { title: task.title })}
                onClick={onAddSubtask}
              >
                <PlusIcon />
              </Button>
            </Hint>
          )}
        </div>
      </TableCell>
      <TableCell>
        <AssigneeMenu
          users={task.assignees}
          dueDate={task.due_date}
          onChange={(assignee_ids) => updateTask(task.id, { assignee_ids })}
        />
      </TableCell>
      <TableCell className={cn("text-right", hideWhenNarrow.due)}>
        <DueDate task={task} />
      </TableCell>
      <TableCell className={cn("text-right", hideWhenNarrow.time)}>
        {!task.project.is_template && (
          <QuickTimeEntry task={task} display="hover" />
        )}
      </TableCell>
      <TableCell className={cn("text-right", hideWhenNarrow.details)}>
        <EstimateMenu task={task} parent={parent} display="hover" />
      </TableCell>
      <TableCell
        className={cn("text-right font-mono text-xs", hideWhenNarrow.details)}
      >
        {task.subtask_count > 0 && (
          <Hint
            label={t("tasks.subtasksDone", {
              done: task.subtask_done_count,
              total: task.subtask_count,
            })}
          >
            <span>
              {task.subtask_done_count}/{task.subtask_count}
            </span>
          </Hint>
        )}
      </TableCell>
      <TableCell className="pr-2 text-right">
        <ArchiveTaskButton task={task} variant="row" />
      </TableCell>
    </TableRow>
  )
}

/** A one-line form: type a title, press Enter, keep typing the next one. */
export function QuickAddTask({
  projectId,
  parentId,
  onClose,
  className,
}: {
  projectId: string
  parentId?: string
  /** Makes it a temporary row: focused right away, closed with Escape or by leaving it empty. */
  onClose?: () => void
  className?: string
}) {
  const { t } = useTranslation()
  const { createTask } = useTaskMutations()
  const [title, setTitle] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit() {
    const trimmed = title.trim()
    if (!trimmed || saving) return
    setSaving(true)
    const created = await createTask({
      project_id: projectId,
      parent_id: parentId ?? null,
      title: trimmed,
    })
    setSaving(false)
    if (created) setTitle("")
  }

  return (
    <form
      className={cn("flex items-center gap-2 border-t p-2", className)}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <PlusIcon aria-hidden className="text-muted-foreground ml-2 size-4" />
      <Input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        autoFocus={onClose !== undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape" && onClose) onClose()
        }}
        onBlur={(event) => {
          // Leaving it (except for its own Add button) closes it when nothing was typed.
          if (
            onClose &&
            !title.trim() &&
            !event.currentTarget.form?.contains(event.relatedTarget)
          ) {
            onClose()
          }
        }}
        placeholder={
          parentId ? t("tasks.quickAddSubtask") : t("tasks.quickAdd")
        }
        aria-label={parentId ? t("tasks.quickAddSubtask") : t("tasks.quickAdd")}
        className="border-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={!title.trim()}
      >
        {t("actions.add")}
      </Button>
    </form>
  )
}
