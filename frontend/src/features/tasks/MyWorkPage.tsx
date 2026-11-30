import { keepPreviousData } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { ChevronRightIcon, CircleCheckBigIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { TaskRead } from "@/api/generated/model"
import { ViewPage } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { useListTasks } from "@/api/generated/tasks/tasks"
import { useGetMe } from "@/api/generated/users/users"
import { Page } from "@/components/Page"
import { SortableTableHead } from "@/components/SortableTableHead"
import { TruncatedText } from "@/components/TruncatedText"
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
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { TodayPlan } from "@/features/planning/TodayPlan"
import { ProjectDot } from "@/features/projects/color"
import { FavoriteFiltersButton } from "@/features/views/FavoriteFiltersButton"
import { compareText, parseSort, type Sort, sortBy } from "@/lib/sorting"
import { useStoredState } from "@/lib/storedState"

import { BlockedIndicator } from "./BlockedIndicator"
import { BulkEditBar } from "./BulkEditBar"
import { DueDate } from "./DueDate"
import { type TaskFilters, toListParams } from "./filters"
import {
  projectGroups,
  type UrgencyGroup,
  urgencyGroup,
  urgencyGroups,
} from "./grouping"
import { MyWorkEmpty } from "./MyWorkEmpty"
import { MyWorkKpis } from "./MyWorkKpis"
import { RepeatIndicator } from "./RepeatIndicator"
import { RiskIndicator } from "./RiskIndicator"
import {
  SelectAllCheckbox,
  SelectTaskCheckbox,
  type TaskSelection,
  taskRowProps,
  useTaskSelection,
} from "./selection"
import { StatusSelect } from "./status"
import { TaskFilterBar } from "./TaskFilterBar"
import { useTaskMutations } from "./useTaskMutations"

/** Whether My work shows everything open assigned to me (no narrowing filter). */
export function showsAllOpen(filters: TaskFilters): boolean {
  return (
    (filters.status === undefined || filters.status === "open") &&
    !filters.due &&
    !filters.blocked &&
    !filters.customer &&
    !filters.project &&
    !filters.recent
  )
}

const SORT_KEYS = ["title", "project", "status", "due"] as const
type SortKey = (typeof SORT_KEYS)[number]

/** Until a column is picked: the nearest due date first. */
const DEFAULT_SORT: Sort<SortKey> = { key: "due", direction: "asc" }

// Up the list: what's being worked on before what hasn't started.
const STATUS_ORDER: TaskRead["status"][] = [
  "in_progress",
  "not_started",
  "paused",
  "done",
  "closed",
]

/** What a column sorts by. */
function sortValue(task: TaskRead, key: SortKey): string | number | null {
  switch (key) {
    case "title":
      return task.title
    case "project":
      return task.project.name
    case "status":
      return STATUS_ORDER.indexOf(task.status)
    case "due":
      return task.due_date
  }
}

/** A group's tasks sorted by the column (empty dates last); where that's a tie, in
 *  progress before not started, then by due date, and a project's rows together (a
 *  parent task's subtasks one below the other). */
export function sortMyWork(
  tasks: readonly TaskRead[],
  sort: Sort<SortKey>,
): TaskRead[] {
  const tied = [...tasks].sort(
    (a, b) =>
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
      (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
      compareText(a.project.name, b.project.name) ||
      compareText(a.parent?.title ?? a.title, b.parent?.title ?? b.title) ||
      a.position - b.position,
  )
  // A stable sort, so the ties keep that order.
  return sortBy(tied, sort, sortValue)
}

/** Keeps a parent task's subtasks (and the parent) together, where the most urgent of
 *  them stands, so related rows of a project come one below the other. */
export function keepFamiliesTogether(tasks: readonly TaskRead[]): TaskRead[] {
  const families = new Map<string, TaskRead[]>()
  for (const task of tasks) {
    const family = task.parent?.id ?? task.id
    families.set(family, [...(families.get(family) ?? []), task])
  }
  return [...families.values()].flat()
}

function parseKeys(stored: unknown): string[] | undefined {
  return Array.isArray(stored)
    ? stored.filter((key): key is string => typeof key === "string")
    : undefined
}

type Grouping = "due" | "project"

/** The start page: the tasks assigned to me across all projects (open ones by default),
 *  grouped by urgency (see UrgencyGroup) or by customer and project. Mentions and other news are in the bell. */
export function MyWorkPage({
  filters,
  onFiltersChange,
}: {
  filters: TaskFilters
  onFiltersChange: (filters: TaskFilters) => void
}) {
  const { t } = useTranslation()
  const me = useGetMe()
  const params = toListParams(
    { ...filters, assignee: "me" },
    { meId: me.data?.id, defaultStatus: "open" },
  )
  // Keeps the current rows on screen while a filter change loads, instead of a skeleton.
  const tasks = useListTasks(params, {
    query: { enabled: me.isSuccess, placeholderData: keepPreviousData },
  })
  // Which of them you got lately, for "Neu für mich".
  const recent = useListTasks(
    toListParams(
      { ...filters, assignee: "me", recent: true },
      { meId: me.data?.id, defaultStatus: "open" },
    ),
    { query: { enabled: me.isSuccess, placeholderData: keepPreviousData } },
  )
  const newIds = new Set((recent.data ?? []).map((task) => task.id))
  const projects = useListProjects()
  // Per browser: how the tasks are grouped, the column the tables are sorted by (all
  // groups alike; the nearest due date first until one is picked), and the groups
  // folded away (per grouping).
  const [grouping, setGrouping] = useStoredState<Grouping>(
    "kapok.my-work-grouping",
    "due",
    (stored) => (stored === "due" || stored === "project" ? stored : undefined),
  )
  const [sort, setSort] = useStoredState<Sort<SortKey>>(
    "kapok.my-work-sort",
    DEFAULT_SORT,
    (stored) => parseSort(SORT_KEYS)(stored) ?? undefined,
  )
  // What hasn't started and what's paused stay folded until opened.
  const [foldedByDue, setFoldedByDue] = useStoredState<string[]>(
    "kapok.my-work-folded-urgency",
    ["notStarted", "paused"],
    parseKeys,
  )
  const [foldedByProject, setFoldedByProject] = useStoredState<string[]>(
    "kapok.my-work-folded-projects",
    [],
    parseKeys,
  )
  const [folded, setFolded] =
    grouping === "due"
      ? [foldedByDue, setFoldedByDue]
      : [foldedByProject, setFoldedByProject]
  // One selection across the due groups; every task is in one of them, so all rows are shown.
  const selection = useTaskSelection(tasks.isError ? [] : (tasks.data ?? []))

  const customerOf = (projectId: string) =>
    projects.data?.find((project) => project.id === projectId)?.customer
      ?.name ?? null

  const groupLabels: Record<UrgencyGroup, string> = {
    soon: t("tasks.groups.soon"),
    new: t("tasks.groups.new"),
    inProgress: t("tasks.groups.inProgress"),
    notStarted: t("tasks.groups.notStarted"),
    finished: t("tasks.groups.finished"),
    paused: t("tasks.groups.paused"),
  }

  return (
    // Room for the bulk edit bar, so it doesn't cover the last rows.
    <Page className={selection.selected.length > 0 ? "pb-16" : undefined}>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">
          {t("myWork.title")}
        </h1>
        <p className="text-muted-foreground text-sm">{t("myWork.subtitle")}</p>
      </header>

      {me.data && <MyWorkKpis meId={me.data.id} />}
      {me.data && <TodayPlan meId={me.data.id} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-semibold">{t("myTasks.title")}</h2>
          <ToggleGroup
            variant="outline"
            size="sm"
            aria-label={t("myTasks.grouping.label")}
            value={[grouping]}
            onValueChange={(value) => {
              const next = value[0] as Grouping | undefined
              if (next) setGrouping(next)
            }}
          >
            <ToggleGroupItem value="due">
              {t("myTasks.grouping.due")}
            </ToggleGroupItem>
            <ToggleGroupItem value="project">
              {t("myTasks.grouping.project")}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <TaskFilterBar
          filters={filters}
          onChange={onFiltersChange}
          show={{
            status: true,
            due: true,
            blocked: true,
            customer: true,
            project: true,
            recent: true,
          }}
          defaultStatus="open"
          favorites={
            <FavoriteFiltersButton page={ViewPage.my_work} search={filters} />
          }
        />
      </div>

      {tasks.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : tasks.isError ? (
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
      ) : tasks.data.length === 0 && showsAllOpen(filters) ? (
        <MyWorkEmpty
          onShowDone={() => onFiltersChange({ ...filters, status: "done" })}
        />
      ) : tasks.data.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleCheckBigIcon />
            </EmptyMedia>
            <EmptyTitle>{t("myTasks.empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("myTasks.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        (grouping === "due"
          ? urgencyGroups.map((group) => ({
              key: group as string,
              label: groupLabels[group],
              tasks: tasks.data.filter(
                (task) => urgencyGroup(task, newIds.has(task.id)) === group,
              ),
              project: null,
            }))
          : projectGroups(tasks.data, customerOf).map((group) => ({
              ...group,
              project: group.tasks[0]?.project ?? null,
            }))
        ).map(({ key: group, label, tasks: inGroup, project }) => {
          if (inGroup.length === 0) return null
          const open = !folded.includes(group)
          return (
            <Collapsible
              key={group}
              open={open}
              onOpenChange={(next) =>
                setFolded(
                  next
                    ? folded.filter((other) => other !== group)
                    : [...folded, group],
                )
              }
              render={<section />}
              className="flex flex-col gap-2"
            >
              <h3 className="text-sm font-semibold">
                <CollapsibleTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="xs"
                      className="group/trigger -ml-2 gap-1.5 text-sm font-semibold"
                    />
                  }
                >
                  <ChevronRightIcon
                    aria-hidden
                    className="text-muted-foreground transition-transform group-data-[panel-open]/trigger:rotate-90"
                  />
                  {project && <ProjectDot color={project.color} />}
                  {label}
                  <span className="text-muted-foreground font-mono text-xs font-normal">
                    {inGroup.length}
                  </span>
                </CollapsibleTrigger>
              </h3>
              <CollapsibleContent>
                <div className="@container/tasks border-y">
                  <MyTaskTable
                    tasks={
                      // By project and in the default order: related rows together.
                      grouping === "project" &&
                      sort.key === DEFAULT_SORT.key &&
                      sort.direction === DEFAULT_SORT.direction
                        ? keepFamiliesTogether(sortMyWork(inGroup, sort))
                        : sortMyWork(inGroup, sort)
                    }
                    selection={selection}
                    label={label}
                    sort={sort}
                    // A third click on a column goes back to the nearest due date first.
                    onSortChange={(next) => setSort(next ?? DEFAULT_SORT)}
                    showProject={grouping === "due"}
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>
          )
        })
      )}
      <BulkEditBar selection={selection} />
    </Page>
  )
}

// As in the project list: on a narrow list (the table's own width, `@container/tasks`)
// the less important columns step aside to leave the title room. No assignee column:
// they're all yours.
const hideWhenNarrow = {
  due: "@max-3xl/tasks:hidden",
  project: "@max-xl/tasks:hidden",
}

function MyTaskTable({
  tasks,
  selection,
  label,
  sort,
  onSortChange,
  showProject,
}: {
  tasks: TaskRead[]
  selection: TaskSelection
  /** The group's name, for the select-all checkbox. */
  label: string
  sort: Sort<SortKey> | null
  onSortChange: (sort: Sort<SortKey> | null) => void
  /** Not when grouped by project: the heading says it. */
  showProject: boolean
}) {
  const { t } = useTranslation()
  const { setStatus } = useTaskMutations()
  const sorting = { sort, onSortChange }

  return (
    // Fixed layout, so the columns line up across the groups.
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-10 pl-4">
            <SelectAllCheckbox
              tasks={tasks}
              selection={selection}
              label={t("tasks.bulk.selectGroup", { group: label })}
            />
          </TableHead>
          <SortableTableHead column="title" {...sorting}>
            {t("tasks.fields.title")}
          </SortableTableHead>
          {showProject && (
            <SortableTableHead
              column="project"
              {...sorting}
              className={cn("w-48", hideWhenNarrow.project)}
            >
              {t("tasks.fields.project")}
            </SortableTableHead>
          )}
          <SortableTableHead column="status" {...sorting} className="w-40">
            {t("tasks.fields.status")}
          </SortableTableHead>
          <SortableTableHead
            column="due"
            {...sorting}
            className={cn("w-32 pr-4", hideWhenNarrow.due)}
          >
            {t("tasks.fields.due")}
          </SortableTableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tasks.map((task) => (
          <TableRow key={task.id} {...taskRowProps(task, selection)}>
            <TableCell className="pl-4">
              <SelectTaskCheckbox task={task} selection={selection} />
            </TableCell>
            <TableCell className="font-medium">
              {/* A long title ends in "…" instead of running into the next column. */}
              <div className="flex items-center gap-2">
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
                <RiskIndicator task={task} />
              </div>
            </TableCell>
            {showProject && (
              <TableCell className={hideWhenNarrow.project}>
                <Link
                  to="/projects/$projectKey"
                  params={{ projectKey: task.project.key }}
                  className="flex min-w-0 items-center gap-2 hover:underline"
                >
                  <ProjectDot color={task.project.color} />
                  <TruncatedText text={task.project.name} />
                </Link>
              </TableCell>
            )}
            <TableCell>
              <StatusSelect
                value={task.status}
                taskId={task.id}
                onChange={(status) => void setStatus(task, status)}
              />
            </TableCell>
            <TableCell className={cn("pr-4", hideWhenNarrow.due)}>
              <DueDate task={task} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
