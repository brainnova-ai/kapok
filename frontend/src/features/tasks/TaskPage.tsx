import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderInputIcon,
  LayoutTemplateIcon,
} from "lucide-react"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { errorCode } from "@/api/errors"
import type { TaskDetailRead, TaskRead } from "@/api/generated/model"
import {
  useGetTask,
  useGetTaskByKey,
  useListTasks,
} from "@/api/generated/tasks/tasks"
import { Hint } from "@/components/Hint"
import {
  MarkdownEditor,
  type MarkdownEditorHandle,
} from "@/components/MarkdownEditor"
import { Page } from "@/components/Page"
import { Badge } from "@/components/ui/badge"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { CategoryField } from "@/features/categories/CategoryField"
import { TaskDiscussion } from "@/features/comments/TaskDiscussion"
import { NotFoundPage } from "@/features/errors/NotFoundPage"
import { TaskFiles } from "@/features/files/TaskFiles"
import { GithubLinks } from "@/features/github/GithubLinks"
import { useReadWhileViewing } from "@/features/notifications/useNotifications"
import { ProjectDot } from "@/features/projects/color"
import { SaveAsTemplateDialog } from "@/features/projects/SaveAsTemplateDialog"
import { QuickTimeEntry } from "@/features/time/QuickTimeEntry"
import { TaskTimeCard } from "@/features/time/TaskTimeCard"
import { UsageBar } from "@/features/time/UsageBar"
import { useTimer } from "@/features/time/useTimeMutations"
import { FavoriteTaskButton } from "@/features/views/FavoriteTaskButton"
import {
  formatDateTime,
  formatDuration,
  formatDurationInput,
} from "@/lib/format"
import { useInstance } from "@/lib/instance"
import { useShortcuts } from "@/lib/shortcuts"
import { ArchiveTaskButton } from "./ArchiveTaskButton"
import { AssigneeMenu, AssigneePicker } from "./Assignees"
import { BlockedIndicator } from "./BlockedIndicator"
import { DatePicker } from "./DatePicker"
import { Dependencies } from "./Dependencies"
import { DueDate, dueState } from "./DueDate"
import {
  EstimateError,
  EstimateMenu,
  SubtaskEstimateNote,
  useEstimateSave,
} from "./EstimateEditor"

import { MoveTaskDialog } from "./MoveTaskDialog"
import { RepeatField } from "./RepeatField"
import { isOpen, StatusSelect } from "./status"
import { TaskExportButton } from "./TaskExportButton"
import { QuickAddTask, splitSubtasks } from "./TaskList"
import { useTaskMutations } from "./useTaskMutations"

export function TaskPage({ taskKey }: { taskKey: string }) {
  const { t } = useTranslation()
  const task = useGetTaskByKey(taskKey)

  if (task.isPending) {
    return (
      <Page className="gap-4">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-8 w-96" />
        <Skeleton className="h-40 w-full" />
      </Page>
    )
  }

  if (task.isError) {
    if (errorCode(task.error) === "task_not_found") {
      return (
        <NotFoundPage title={t("tasks.notFound")}>
          <Link to="/projects" className={buttonVariants()}>
            {t("projects.backToList")}
          </Link>
        </NotFoundPage>
      )
    }
    return (
      <Page>
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("tasks.loadOneError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => void task.refetch()}>
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    )
  }

  // Keyed, so moving to another task starts fresh (e.g. an open blocker picker closes).
  return <TaskDetails key={task.data.id} task={task.data} />
}

function TaskDetails({ task }: { task: TaskDetailRead }) {
  const { t } = useTranslation()
  const { setStatus } = useTaskMutations()
  const { running, startTimer, stopTimer } = useTimer()
  const archived = task.archived_at !== null
  const finished = !isOpen(task.status)

  // `t` is the time card's start/stop button. A finished or archived task, or one in a
  // template (no time there), isn't timed by a single key (the timer search doesn't offer
  // it either): the key goes on to that search.
  useShortcuts({
    t: () => {
      if (running?.task.id === task.id) {
        void stopTimer().then((stopped) => {
          if (stopped) toast.success(t("time.toast.stopped", { key: task.key }))
        })
        return
      }
      if (archived || finished || task.project.is_template) return false
      void startTimer(task.id).then((started) => {
        if (started) toast.success(t("search.timerStarted", { key: task.key }))
      })
    },
  })
  const [savingAsTemplate, setSavingAsTemplate] = useState(false)
  const [moving, setMoving] = useState(false)
  // Seeing the task reads its notifications (new comments, status, ...).
  useReadWhileViewing({ taskId: task.id })

  return (
    <Page>
      <header className="flex flex-col gap-3">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink render={<Link to="/projects" />}>
                {t("nav.projects")}
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbLink
                render={
                  <Link
                    to="/projects/$projectKey"
                    params={{ projectKey: task.project.key }}
                  />
                }
                className="inline-flex items-center gap-1.5"
              >
                <ProjectDot color={task.project.color} />
                {task.project.name}
              </BreadcrumbLink>
            </BreadcrumbItem>
            {task.parent && (
              <>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbLink
                    render={
                      <Link
                        to="/tasks/$taskKey"
                        params={{ taskKey: task.parent.key }}
                      />
                    }
                  >
                    {task.parent.title}
                  </BreadcrumbLink>
                </BreadcrumbItem>
              </>
            )}
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage className="font-mono">{task.key}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <div className="flex items-start gap-3">
          <StatusSelect
            variant="icon"
            value={task.status}
            taskId={task.id}
            onChange={(status) => void setStatus(task, status)}
            // Sized to the title next to it.
            className="mt-1 size-8 data-[size=sm]:h-8 [&_svg]:size-5"
          />
          <TitleInput task={task} />
          {archived && (
            <Badge variant="outline" className="mt-2">
              {t("tasks.archived")}
            </Badge>
          )}
          {/* Next to archive, like it: a few actions don't need a "⋯" menu. */}
          {!task.project.is_template && !archived && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon-sm"
                    className="text-muted-foreground mt-1"
                    aria-label={t("tasks.move.title")}
                    onClick={() => setMoving(true)}
                  />
                }
              >
                <FolderInputIcon />
              </TooltipTrigger>
              <TooltipContent>{t("tasks.move.title")}</TooltipContent>
            </Tooltip>
          )}
          {/* Main tasks only: their export takes in the subtasks' time. */}
          {!task.project.is_template && task.parent === null && (
            <TaskExportButton
              task={task}
              className="text-muted-foreground mt-1"
            />
          )}
          {!task.project.is_template && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon-sm"
                    className="text-muted-foreground mt-1"
                    aria-label={t("templates.saveAs.action")}
                    onClick={() => setSavingAsTemplate(true)}
                  />
                }
              >
                <LayoutTemplateIcon />
              </TooltipTrigger>
              <TooltipContent>{t("templates.saveAs.action")}</TooltipContent>
            </Tooltip>
          )}
          <ArchiveTaskButton task={task} variant="header" className="mt-1" />
          {!task.project.is_template && !archived && (
            <FavoriteTaskButton
              task={task}
              className="text-muted-foreground mt-1"
            />
          )}
        </div>
      </header>
      <MoveTaskDialog task={task} open={moving} onOpenChange={setMoving} />
      <SaveAsTemplateDialog
        open={savingAsTemplate}
        onOpenChange={setSavingAsTemplate}
        source={{ task }}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Description task={task} />
          {task.parent === null && <Subtasks task={task} />}
          <Dependencies task={task} />
          {/* Templates are copied without files. */}
          {!task.project.is_template && <TaskFiles task={task} />}
          {!task.project.is_template && <GithubLinks task={task} />}
          <TaskDiscussion task={task} />
        </div>
        {/* Stays in view while the description and discussion scroll by; scrolls
            itself only on screens too short for it (padded, so rings aren't clipped).
            The cards keep their height (shrink-0), or they'd be squeezed and clipped
            instead of the column scrolling. */}
        <div className="flex flex-col gap-4 *:shrink-0 lg:sticky lg:top-5 lg:-m-1 lg:max-h-[calc(100svh-6rem+0.5rem)] lg:overflow-y-auto lg:p-1">
          <Properties task={task} />
          {/* Templates aren't worked on, so no time is logged on them. */}
          {!task.project.is_template && <TaskTimeCard task={task} />}
        </div>
      </div>
    </Page>
  )
}

/** The title, edited in place; saved when leaving the field or pressing Enter. */
function TitleInput({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const { updateTask } = useTaskMutations()

  return (
    <Input
      // Re-mounts with the saved title, so the field never holds a stale copy.
      key={task.title}
      defaultValue={task.title}
      aria-label={t("tasks.fields.title")}
      className="-ml-2 h-auto flex-1 border-transparent px-2 py-1 text-xl font-semibold tracking-tight shadow-none hover:border-input md:text-xl dark:bg-transparent"
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur()
        if (event.key === "Escape") {
          event.currentTarget.value = task.title
          event.currentTarget.blur()
        }
      }}
      onBlur={(event) => {
        const title = event.target.value.trim()
        if (!title) event.target.value = task.title
        else if (title !== task.title) void updateTask(task.id, { title })
      }}
    />
  )
}

function Description({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const { updateTask } = useTaskMutations()
  const editor = useRef<MarkdownEditorHandle>(null)

  // `e`: into the description, as if clicked.
  useShortcuts({ e: () => editor.current?.focus() })

  return (
    <section className="flex flex-col gap-1">
      <h2 className="text-base font-semibold">
        {t("tasks.fields.description")}
      </h2>
      <div className="-mx-3">
        <MarkdownEditor
          ref={editor}
          value={task.description_md}
          onChange={(description_md) =>
            void updateTask(task.id, { description_md })
          }
          placeholder={t("tasks.descriptionPlaceholder")}
          aria-label={t("tasks.fields.description")}
        />
      </div>
    </section>
  )
}

/** A subtask's "logged / estimate" (the slash says the two belong together) as two
 *  columns of the subtask grid, so the slashes line up, with one hint for both. Without
 *  an estimate just the logged time; in templates (no time) just the estimate. */
function SubtaskTime({
  task,
  withLogged,
}: {
  task: TaskRead
  withLogged: boolean
}) {
  const { t } = useTranslation()
  const logged = task.logged_total_minutes
  const estimate = task.estimate_total_minutes
  const label =
    estimate === null
      ? withLogged
        ? t("time.quick.logged", { logged: formatDuration(logged) })
        : undefined
      : t("tasks.estimate.usage", {
          logged: formatDuration(logged),
          estimate: formatDuration(estimate),
        })

  return (
    <Hint label={label}>
      <span className="col-span-2 grid grid-cols-subgrid items-center font-mono text-xs">
        <span
          className={cn(
            "text-right",
            logged === 0 ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {withLogged && formatDuration(logged)}
        </span>
        <span
          className={cn(
            "-ml-2 flex justify-between gap-1",
            estimate !== null && logged > estimate
              ? "text-destructive"
              : "text-muted-foreground",
          )}
        >
          {estimate !== null && (
            <>
              {withLogged && <span aria-hidden>/</span>}
              {formatDuration(estimate)}
            </>
          )}
        </span>
      </span>
    </Hint>
  )
}

function Subtasks({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const { updateTask } = useTaskMutations()
  const subtasks = useListTasks({ parent_id: task.id })
  // As in the project list: finished subtasks fold away while the task is open.
  const [finishedShown, setFinishedShown] = useState(false)
  const { shown, folded } = splitSubtasks(
    task,
    subtasks.data ?? [],
    finishedShown,
  )
  const finishedCount = finishedShown
    ? (subtasks.data ?? []).filter((subtask) => !isOpen(subtask.status)).length
    : folded.length
  const rows = shown.length + (finishedCount > 0 ? 1 : 0)

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">
        {t("tasks.fields.subtasks")}
        {task.subtask_count > 0 && (
          <span className="text-muted-foreground ml-2 font-mono text-xs font-normal">
            {task.subtask_done_count}/{task.subtask_count}
          </span>
        )}
      </h2>
      <div className="border-y">
        {rows > 0 && (
          // One grid for all rows (each row a subgrid), so status, title, due date, time,
          // estimate and people line up as columns, each as wide as its widest value.
          // Every cell is always rendered, even empty, so no value slips a column.
          <ul className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto_auto_auto_auto] gap-x-3 divide-y">
            {/* Above the subtasks, so it's in view however many there are. */}
            {finishedCount > 0 && (
              <li className="col-span-full px-3 py-0.5">
                <Button
                  variant="ghost"
                  size="xs"
                  className="text-muted-foreground -ml-2"
                  aria-expanded={finishedShown}
                  onClick={() => setFinishedShown((was) => !was)}
                >
                  {finishedShown ? <ChevronDownIcon /> : <ChevronRightIcon />}
                  {finishedShown
                    ? t("tasks.finishedSubtasks.hide")
                    : t("tasks.finishedSubtasks.show", {
                        count: finishedCount,
                      })}
                </Button>
              </li>
            )}
            {shown.map((subtask) => (
              <li
                key={subtask.id}
                className="group/row col-span-full grid grid-cols-subgrid items-center px-3 py-1"
              >
                {/* The icon alone (its name on hover): the badge took a fifth of the row. */}
                <StatusSelect
                  variant="icon"
                  taskId={subtask.id}
                  value={subtask.status}
                  onChange={(status) => void updateTask(subtask.id, { status })}
                />
                <span className="flex min-w-0 items-center gap-1.5">
                  <Hint label={subtask.title} whenCut>
                    <Link
                      to="/tasks/$taskKey"
                      params={{ taskKey: subtask.key }}
                      className="min-w-0 truncate text-sm hover:underline"
                    >
                      {subtask.title}
                    </Link>
                  </Hint>
                  <BlockedIndicator task={subtask} />
                </span>
                <span className="flex justify-end">
                  <DueDate task={subtask} />
                </span>
                <span className="flex">
                  {!task.project.is_template && (
                    <QuickTimeEntry task={subtask} display="button" />
                  )}
                </span>
                <SubtaskTime
                  task={subtask}
                  withLogged={!task.project.is_template}
                />
                <span className="-ml-2 flex">
                  <EstimateMenu task={subtask} parent={task} display="button" />
                </span>
                <AssigneeMenu
                  users={subtask.assignees}
                  dueDate={subtask.due_date}
                  onChange={(assignee_ids) =>
                    updateTask(subtask.id, { assignee_ids })
                  }
                />
                <ArchiveTaskButton task={subtask} variant="row" />
              </li>
            ))}
          </ul>
        )}
        {subtasks.isPending && <Skeleton className="m-2 h-8" />}
        <QuickAddTask
          projectId={task.project.id}
          parentId={task.id}
          // Without rows above it, its top border would double the frame's.
          className={rows > 0 ? undefined : "border-t-0"}
        />
      </div>
    </section>
  )
}

const INHERIT = "inherit"

function Properties({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const { jourFixe } = useInstance()
  const { updateTask } = useTaskMutations()
  const [statusOpen, setStatusOpen] = useState(false)
  const [dueOpen, setDueOpen] = useState(false)
  const assignees = useRef<HTMLInputElement>(null)

  useShortcuts({
    s: () => setStatusOpen(true),
    a: () => assignees.current?.focus(),
    d: () => setDueOpen(true),
  })

  const billableItems = [
    {
      value: INHERIT,
      label: t("tasks.billable.inherit", {
        value: task.billable_effective
          ? t("tasks.billable.yes")
          : t("tasks.billable.no"),
      }),
    },
    { value: "yes", label: t("tasks.billable.yes") },
    { value: "no", label: t("tasks.billable.no") },
  ]
  const billableValue =
    task.billable === null ? INHERIT : task.billable ? "yes" : "no"

  return (
    <Card>
      <CardContent>
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel>{t("tasks.fields.status")}</FieldLabel>
            <StatusSelect
              value={task.status}
              onChange={(status) => void updateTask(task.id, { status })}
              variant="field"
              className="w-full"
              open={statusOpen}
              onOpenChange={setStatusOpen}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="assignees">
              {t("tasks.fields.assignees")}
            </FieldLabel>
            <AssigneePicker
              id="assignees"
              inputRef={assignees}
              value={task.assignees}
              dueDate={task.due_date}
              onChange={(assignee_ids) =>
                void updateTask(task.id, { assignee_ids })
              }
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="start-date">
                {t("tasks.fields.start")}
              </FieldLabel>
              <DatePicker
                id="start-date"
                label={t("tasks.fields.start")}
                value={task.start_date}
                onChange={(start_date) =>
                  void updateTask(task.id, { start_date })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="due-date">
                {t("tasks.fields.due")}
              </FieldLabel>
              <DatePicker
                id="due-date"
                label={t("tasks.fields.due")}
                value={task.due_date}
                tone={dueState(task)}
                onChange={(due_date) => void updateTask(task.id, { due_date })}
                open={dueOpen}
                onOpenChange={setDueOpen}
              />
            </Field>
          </div>
          <RepeatField task={task} />
          <EstimateField task={task} />
          {/* Only where a jour fixe is split across projects (JOUR_FIXE). */}
          {jourFixe && (
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="jour-fixe">
                  {t("tasks.jourFixe.label")}
                </FieldLabel>
                <FieldDescription>
                  {t("tasks.jourFixe.description")}
                </FieldDescription>
              </FieldContent>
              <Switch
                id="jour-fixe"
                checked={task.jour_fixe}
                onCheckedChange={(jour_fixe) =>
                  void updateTask(task.id, { jour_fixe })
                }
              />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="billable">
              {t("tasks.fields.billable")}
            </FieldLabel>
            <Select
              items={billableItems}
              value={billableValue}
              onValueChange={(value) => {
                if (value === null || value === billableValue) return
                void updateTask(task.id, {
                  billable: value === INHERIT ? null : value === "yes",
                })
              }}
            >
              <SelectTrigger id="billable" size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {billableItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <CategoryField task={task} />
          <p className="text-muted-foreground text-xs">
            {t("tasks.createdAt", { date: formatDateTime(task.created_at) })}
          </p>
        </FieldGroup>
      </CardContent>
    </Card>
  )
}

/** The task's own estimate, edited in place like the title; a parent's covers its
 *  subtasks' (changing it asks first, see useEstimateSave), a subtask's stays within
 *  what its parent's leaves. Leaving the field with a text that can't be saved brings the
 *  saved estimate back. Shows logged vs. estimated time (both with subtasks)
 *  below. */
function EstimateField({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const saved = formatDurationInput(task.estimate_minutes)
  const input = useRef<HTMLInputElement>(null)
  const parent = useGetTask(task.parent?.id ?? "", {
    query: { enabled: task.parent !== null },
  }).data
  // Enter saves itself: its blur doesn't save again.
  const entered = useRef(false)
  const { error, setError, save, leave, dialog } = useEstimateSave(task, {
    parent,
    // The field keeps what was typed; a value that isn't kept goes back to the saved one.
    onReset: () => {
      if (input.current) input.current.value = saved
    },
  })
  const total = task.estimate_total_minutes
  const remaining = total === null ? 0 : total - task.logged_total_minutes

  return (
    <Field data-invalid={error !== null || undefined}>
      <FieldLabel htmlFor="estimate">{t("tasks.fields.estimate")}</FieldLabel>
      <Input
        ref={input}
        id="estimate"
        // Re-mounts with the saved value, so the field never holds a stale copy.
        key={saved}
        defaultValue={saved}
        placeholder={t("tasks.estimate.placeholder")}
        aria-invalid={error !== null || undefined}
        className="h-8"
        onKeyDown={(event) => {
          // A text that can't be saved stays, with why, until it's fixed or left.
          if (event.key === "Enter" && save(event.currentTarget.value)) {
            entered.current = true
            event.currentTarget.blur()
          }
          if (event.key === "Escape") {
            event.currentTarget.value = saved
            setError(null)
            event.currentTarget.blur()
          }
        }}
        onBlur={(event) => {
          if (entered.current) entered.current = false
          else leave(event.target.value)
        }}
      />
      <EstimateError task={task} error={error} />
      <SubtaskEstimateNote task={task} parent={parent} />
      {dialog}
      {total !== null && (
        <UsageBar
          className="mt-1"
          used={task.logged_total_minutes}
          planned={total}
          text={t("tasks.estimate.usage", {
            logged: formatDuration(task.logged_total_minutes),
            estimate: formatDuration(total),
          })}
          label={t("tasks.fields.estimate")}
          overLabel={t("tasks.estimate.over")}
          color={task.project.color}
        />
      )}
      {total !== null && (
        <FieldDescription>
          {remaining >= 0
            ? t("tasks.estimate.remaining", {
                value: formatDuration(remaining),
              })
            : t("tasks.estimate.overBy", {
                value: formatDuration(-remaining),
              })}
        </FieldDescription>
      )}
    </Field>
  )
}
