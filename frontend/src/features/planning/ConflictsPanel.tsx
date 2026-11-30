import { useIsMutating, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  CalendarClockIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type {
  WorkloadConflicts,
  WorkloadItem,
  WorkloadSuggestion,
} from "@/api/generated/model"
import {
  getUpdateTasksMutationKey,
  useUpdateTasks,
} from "@/api/generated/tasks/tasks"
import { invalidateTables } from "@/api/liveUpdates"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import { ProjectDot } from "@/features/projects/color"
import { formatDuration, formatMonthLong } from "@/lib/format"

import {
  appliedText,
  budgetTitle,
  type ConflictsSummary,
  changeText,
  conflictCount,
  conflictKey,
  conflictTitle,
  type Names,
  resultText,
} from "./conflicts"
import { FlagLabel, type PlanData } from "./PlanTable"
import { NOBODY } from "./planning"

/** The conflicts query, as far as the panel needs it. */
export interface ConflictsQuery {
  data: WorkloadConflicts | undefined
  isPending: boolean
  isError: boolean
  refetch: () => unknown
}

/** The conflicts tab's label: "Konflikte" with the count (red when there are any). */
export function ConflictsTabLabel({
  conflicts,
}: {
  /** The plan's (without suggestions): there before the tab's own query. */
  conflicts: ConflictsSummary | undefined
}) {
  const { t } = useTranslation()
  const count = conflictCount(conflicts)
  return (
    <>
      {count > 0 ? (
        <TriangleAlertIcon className="text-destructive" />
      ) : (
        <CalendarClockIcon />
      )}
      {conflicts && (
        <Badge
          variant={count > 0 ? "destructive" : "secondary"}
          className="font-mono"
        >
          {count}
        </Badge>
      )}
      {t("planning.conflicts.title")}
    </>
  )
}

const domId = (key: string) => `conflict-${key}`

/** The conflicts by week and person, each expandable to its tasks and the suggestions;
 *  the budgets the plan goes over; the work without a due date and dates for it. */
export function ConflictsPanel({
  query,
  data,
  focus,
}: {
  query: ConflictsQuery
  data: PlanData
  /** A conflict to open and scroll to, and when that was asked (to ask again). */
  focus: { key: string; at: number } | null
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  // The query starts when the panel opens: a conflict asked for then is there only later.
  const loaded = query.data !== undefined

  useEffect(() => {
    if (focus === null) return
    setExpanded((current) => new Set(current).add(focus.key))
    if (loaded)
      document
        .getElementById(domId(focus.key))
        ?.scrollIntoView?.({ block: "nearest" })
  }, [focus, loaded])

  if (query.isPending) return <Skeleton className="h-32 w-full" />
  if (query.isError || !query.data) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-muted-foreground text-sm">
          {t("planning.conflicts.loadError")}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          {t("actions.retry")}
        </Button>
      </div>
    )
  }

  const conflicts = query.data
  const names: Names = {
    people: data.people,
    tasks: new Map([
      ...data.tasks,
      ...conflicts.tasks.map((task) => [task.id, task] as const),
    ]),
  }
  const toggle = (key: string, open: boolean) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (open) next.add(key)
      else next.delete(key)
      return next
    })

  return (
    <div className="flex flex-col gap-4">
      {conflicts.conflicts.length === 0 && conflicts.budgets.length === 0 && (
        <p className="text-muted-foreground text-sm">
          {t("planning.conflicts.none")}
        </p>
      )}
      {conflicts.conflicts.length > 0 && (
        <ul className="flex flex-col gap-1">
          {conflicts.conflicts.map((conflict) => {
            const key = conflictKey(conflict)
            return (
              <Entry
                key={key}
                id={domId(key)}
                title={conflictTitle(t, names, conflict)}
                open={expanded.has(key)}
                onOpenChange={(open) => toggle(key, open)}
              >
                <Items data={data} names={names} items={conflict.items} />
                <Suggestions
                  names={names}
                  suggestions={conflict.suggestions}
                  personId={conflict.person_id}
                />
              </Entry>
            )
          })}
        </ul>
      )}
      {conflicts.budgets.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">
            {t("planning.conflicts.budgets")}
          </h3>
          <ul className="flex flex-col gap-2">
            {conflicts.budgets.map((budget) => {
              const project = data.projects.get(budget.project_id)
              return (
                <li
                  key={`${budget.project_id}-${budget.month}`}
                  className="flex flex-col gap-1"
                >
                  <span className="flex items-start gap-1.5 text-sm">
                    <TriangleAlertIcon
                      aria-hidden
                      className="text-destructive mt-0.5 size-3.5 shrink-0"
                    />
                    {project && (
                      <ProjectDot color={project.color} className="mt-1.5" />
                    )}
                    <span>
                      {project?.name} · {budgetTitle(t, budget)}
                    </span>
                  </span>
                  {project && (
                    <Link
                      to="/projects/$projectKey"
                      params={{ projectKey: project.key }}
                      className="text-primary ml-5 text-xs underline-offset-4 hover:underline"
                    >
                      {t("planning.conflicts.checkEstimates")}
                    </Link>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {conflicts.undated.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t("planning.undated")}</h3>
          <ul className="flex flex-col gap-1">
            {conflicts.undated.map((work) => {
              const key = `undated|${work.person_id ?? NOBODY}`
              return (
                <Entry
                  key={key}
                  id={domId(key)}
                  title={t("planning.conflicts.undated", {
                    person:
                      work.person_id === null
                        ? t("tasks.unassigned")
                        : (data.people.get(work.person_id)?.name ?? ""),
                    minutes: formatDuration(work.minutes),
                  })}
                  open={expanded.has(key)}
                  onOpenChange={(open) => toggle(key, open)}
                  quiet
                >
                  <Items data={data} names={names} items={work.items} />
                  <Suggestions
                    names={names}
                    suggestions={work.suggestions}
                    personId={work.person_id}
                  />
                </Entry>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}

/** One conflict (or someone's undated work): its title, expandable to the rest. */
function Entry({
  id,
  title,
  open,
  onOpenChange,
  quiet = false,
  children,
}: {
  id: string
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Not a conflict: no warning icon. */
  quiet?: boolean
  children: ReactNode
}) {
  return (
    <li id={id} className="scroll-mt-4">
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="group/trigger h-auto w-full items-start justify-start py-1.5 text-left font-normal whitespace-normal aria-expanded:bg-transparent aria-expanded:hover:bg-muted"
            />
          }
        >
          <ChevronRightIcon
            aria-hidden
            className="text-muted-foreground mt-0.5 transition-transform group-data-[panel-open]/trigger:rotate-90"
          />
          {!quiet && (
            <TriangleAlertIcon
              aria-hidden
              className="text-destructive mt-0.5 shrink-0"
            />
          )}
          <span className="font-mono text-xs leading-5">{title}</span>
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-3 pt-1 pb-3 pl-6">
          {children}
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

/** The work behind a conflict, as in the cell's popover. */
function Items({
  data,
  names,
  items,
}: {
  data: PlanData
  names: Names
  items: WorkloadItem[]
}) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((item) => {
        const project = data.projects.get(item.project_id)
        const task = item.task_id ? names.tasks.get(item.task_id) : undefined
        return (
          <li
            key={`${item.source}-${item.task_id}-${item.project_id}-${item.flags.join()}`}
            className="flex items-start gap-2 text-sm"
          >
            {project && <ProjectDot color={project.color} className="mt-1.5" />}
            <div className="flex min-w-0 flex-1 flex-col">
              {task ? (
                <Link
                  to="/tasks/$taskKey"
                  params={{ taskKey: task.key }}
                  className="flex min-w-0 gap-1.5 hover:underline"
                >
                  <span className="text-muted-foreground shrink-0 font-mono text-xs leading-5">
                    {task.key}
                  </span>
                  <span className="truncate">{task.title}</span>
                </Link>
              ) : (
                <span className="truncate">
                  {t("planning.conflicts.reservation", {
                    project: project?.name ?? "",
                  })}
                </span>
              )}
              {item.flags.length > 0 && (
                <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                  {item.flags.map((flag) => (
                    <FlagLabel key={flag} flag={flag} />
                  ))}
                </span>
              )}
            </div>
            <span className="font-mono text-xs leading-5">
              {formatDuration(item.minutes)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** The ways out: the change in words, the result, and "Anwenden". */
function Suggestions({
  names,
  suggestions,
  personId,
}: {
  names: Names
  suggestions: WorkloadSuggestion[]
  /** The conflict's person: the result names only others. */
  personId: string | null
}) {
  const { t } = useTranslation()
  const apply = useApplySuggestion(names)
  const busy = useIsMutating({ mutationKey: getUpdateTasksMutationKey() }) > 0

  if (suggestions.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("planning.conflicts.noSuggestions")}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="text-muted-foreground text-xs font-medium">
        {t("planning.conflicts.suggestions")}
      </h4>
      <ul className="flex flex-col gap-1">
        {suggestions.map((suggestion) => {
          return (
            <li
              key={`${suggestion.move}-${suggestion.task_id}-${suggestion.added_person_id}`}
              className="hover:bg-muted/50 focus-within:bg-muted/50 -mx-1.5 flex items-start gap-2 rounded-md px-1.5 py-1"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm">
                  {changeText(t, names, suggestion)}
                </span>
                <span className="text-muted-foreground font-mono text-xs">
                  {resultText(t, names, suggestion.cells, personId)}
                </span>
                {suggestion.result === "reduces" && (
                  <span className="text-muted-foreground text-xs">
                    {t("planning.conflicts.smaller")}
                  </span>
                )}
                {suggestion.result === "distributes" && (
                  <span className="text-muted-foreground text-xs">
                    {t("planning.conflicts.distributes")}
                  </span>
                )}
                {suggestion.budget_months.length > 0 && (
                  <span className="flex items-start gap-1 text-xs">
                    <CircleAlertIcon
                      aria-hidden
                      className="text-cta-hover mt-0.5 size-3 shrink-0"
                    />
                    {t("planning.conflicts.budgetNote", {
                      months: suggestion.budget_months
                        .map((month) => formatMonthLong(month))
                        .join(", "),
                    })}
                  </span>
                )}
              </div>
              <Button
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => void apply(suggestion)}
              >
                {t("planning.conflicts.apply")}
              </Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Applies a suggestion through the bulk edit (PATCH /api/tasks): a toast with a link
 *  to the task; the plan refreshes with the change. Undo is the normal task edit. */
function useApplySuggestion(names: Names) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const errorMessage = useApiErrorMessage()
  const updateTasks = useUpdateTasks()
  return async (suggestion: WorkloadSuggestion) => {
    try {
      await updateTasks.mutateAsync({ data: suggestion.patch })
      void invalidateTables(queryClient, ["tasks", "task_assignees"])
      const task = names.tasks.get(suggestion.task_id)
      toast.success(appliedText(t, names, suggestion), {
        action: task && {
          label: t("planning.conflicts.openTask"),
          onClick: () =>
            void navigate({
              to: "/tasks/$taskKey",
              params: { taskKey: task.key },
            }),
        },
      })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
}
