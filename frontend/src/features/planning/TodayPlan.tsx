import { Link } from "@tanstack/react-router"
import { ChevronRightIcon, PlayIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { DayPlan, DayPlanWork } from "@/api/generated/model"
import { useGetDayPlan } from "@/api/generated/workload/workload"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ProjectDot } from "@/features/projects/color"
import { useTimer } from "@/features/time/useTimeMutations"
import { today } from "@/lib/dates"
import { formatDuration } from "@/lib/format"

import { useReasonText } from "./reasonText"
import { todayReason, todaySummary } from "./today"
import { UnplannableTasks } from "./UnplannableTasks"

/** "Heute dran" on My work: what kapok suggests I work on today (my capacity without
 *  appointments and what's logged, filled earliest due date first), with a timer per
 *  task; and my open tasks it can't place. A suggestion only: nothing is saved. */
export function TodayPlan({ meId }: { meId: string }) {
  const { t } = useTranslation()
  const day = today()
  const plan = useGetDayPlan({ date_from: day, date_to: day, user_id: [meId] })

  if (plan.isPending) return <Skeleton className="h-32 rounded-xl" />
  // My tasks below are the page's main part; the suggestion just steps aside.
  if (plan.isError) return null
  const person = plan.data.people[0]
  const todayPlan = person?.days[0]
  if (person === undefined || todayPlan === undefined) return null
  const summary = todaySummary(todayPlan)

  return (
    <section
      className="flex flex-col gap-2"
      aria-labelledby="today-plan-title"
      data-feedback="todayPlan"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="today-plan-title" className="text-base font-semibold">
          {t("todayPlan.title")}
        </h2>
        {person.has_schedule && (
          <p className="text-muted-foreground font-mono text-xs">
            {person.calendar
              ? t("todayPlan.summaryWithAppointments", {
                  planned: formatDuration(summary.planned),
                  appointments: formatDuration(summary.appointments),
                  logged: formatDuration(summary.logged),
                })
              : t("todayPlan.summary", {
                  planned: formatDuration(summary.planned),
                  logged: formatDuration(summary.logged),
                })}
          </p>
        )}
      </div>

      {!person.has_schedule ? (
        <p className="text-muted-foreground text-sm">
          {t("todayPlan.noSchedule")}
        </p>
      ) : todayPlan.work.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("todayPlan.empty")}</p>
      ) : (
        <ItemGroup className="gap-1.5">
          {todayPlan.work.map((work) => (
            <TodayRow
              key={`${work.task_id}-${work.flags.join()}`}
              work={work}
              plan={plan.data}
            />
          ))}
        </ItemGroup>
      )}

      {person.unplannable.length > 0 && (
        <Collapsible className="flex flex-col gap-1">
          <CollapsibleTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                className="group/trigger text-muted-foreground -ml-2 w-fit gap-1.5"
              />
            }
          >
            <ChevronRightIcon
              aria-hidden
              className="transition-transform group-data-[panel-open]/trigger:rotate-90"
            />
            {t("todayPlan.unplannable")}
            <span className="font-mono text-xs">
              {person.unplannable.length}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <UnplannableTasks meId={meId} tasks={person.unplannable} />
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}

function TodayRow({ work, plan }: { work: DayPlanWork; plan: DayPlan }) {
  const { t } = useTranslation()
  const timer = useTimer()
  const reasonText = useReasonText()
  const task = plan.tasks.find((candidate) => candidate.id === work.task_id)
  const project = plan.projects.find(
    (candidate) => candidate.id === work.project_id,
  )
  if (task === undefined) return null
  const reason = todayReason(work)
  const why = reasonText(reason)
  const repeat = reason.kind === "repeat"
  const running = timer.running?.task.id === task.id

  return (
    <Item variant="outline" size="xs">
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full min-w-0">
          {project && <ProjectDot color={project.color} />}
          <span className="text-muted-foreground font-mono text-xs">
            {task.key}
          </span>
          <Link
            to="/tasks/$taskKey"
            params={{ taskKey: task.key }}
            className="truncate hover:underline"
          >
            {task.title}
          </Link>
        </ItemTitle>
        <ItemDescription
          className={
            reason.kind === "overdue" ? "text-destructive text-xs" : "text-xs"
          }
        >
          {work.continues ? t("todayPlan.goesOn", { reason: why }) : why}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <span className="font-mono text-sm">
          {formatDuration(work.minutes)}
        </span>
        {!repeat && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("todayPlan.startTimer", { key: task.key })}
                  disabled={running || timer.isPending}
                  onClick={() => void timer.startTimer(task.id)}
                />
              }
            >
              <PlayIcon />
            </TooltipTrigger>
            <TooltipContent>
              {t("todayPlan.startTimer", { key: task.key })}
            </TooltipContent>
          </Tooltip>
        )}
      </ItemActions>
    </Item>
  )
}
