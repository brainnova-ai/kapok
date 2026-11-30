import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

import type {
  DayPlan,
  DayPlanDay,
  DayPlanPerson,
  DayPlanWork,
  WorkloadProject,
} from "@/api/generated/model"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ProjectDot, projectBgClass } from "@/features/projects/color"
import { weekDays } from "@/lib/dates"
import {
  formatDayMonth,
  formatDuration,
  formatWeekday,
  parseIsoDate,
} from "@/lib/format"
import { cn } from "@/lib/utils"

import type { Axis } from "./planning"
import { useReasonText } from "./reasonText"
import { todayReason } from "./today"

/** Planung's "Tage": the tasks the day plan puts on each day as small cards (earliest
 *  due date first, continued from the day before ↳), per person (with their
 *  appointments hatched and what's planned of what's free) or per project (with who
 *  works on it). A card after its task's due date is a conflict: it won't be done in
 *  time. A suggestion: nothing is saved. Filters hide cards and rows, never change a
 *  number. */
export function DaysView({
  plan,
  axis,
  projectIds,
  personId,
}: {
  plan: DayPlan
  axis: Axis
  /** Only these projects' cards; null: all. */
  projectIds: Set<string> | null
  /** Only this person's row (cards, per project). */
  personId: string | undefined
}) {
  const { t } = useTranslation()
  // The weekend only when someone works then.
  const dates = (plan.people[0]?.days ?? [])
    .map((day) => day.date)
    .filter((date, index) => {
      if (index < 5) return true
      return plan.people.some((person) => {
        const day = person.days.find((other) => other.date === date)
        return (
          day !== undefined && (day.capacity_minutes > 0 || day.work.length > 0)
        )
      })
    })

  return (
    <div className="flex flex-col gap-3">
      <div className="border-y">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-40 pl-4">
                {axis === "people"
                  ? t("team.person")
                  : t("tasks.fields.project")}
              </TableHead>
              {dates.map((date) => (
                <TableHead
                  key={date}
                  className={cn(
                    "font-mono text-xs",
                    date === plan.today && "text-primary font-semibold",
                  )}
                >
                  {formatWeekday(date)} {formatDayMonth(date)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {axis === "people" ? (
              <PeopleRows
                plan={plan}
                dates={dates}
                projectIds={projectIds}
                personId={personId}
              />
            ) : (
              <ProjectRows
                plan={plan}
                dates={dates}
                projectIds={projectIds}
                personId={personId}
              />
            )}
          </TableBody>
        </Table>
      </div>
      <DaysLegend />
    </div>
  )
}

function EmptyRow({ columns, text }: { columns: number; text: string }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell
        colSpan={columns}
        className="text-muted-foreground py-6 text-center"
      >
        {text}
      </TableCell>
    </TableRow>
  )
}

function DayTableCell({
  date,
  plan,
  children,
}: {
  date: string
  plan: DayPlan
  children: ReactNode
}) {
  return (
    <TableCell className={cn("p-1.5", date === plan.today && "bg-primary/5")}>
      {children}
    </TableCell>
  )
}

function PeopleRows({
  plan,
  dates,
  projectIds,
  personId,
}: {
  plan: DayPlan
  dates: string[]
  projectIds: Set<string> | null
  personId: string | undefined
}) {
  const { t } = useTranslation()
  const people = plan.people.filter(
    (person) => personId === undefined || person.user.id === personId,
  )
  if (people.length === 0) {
    return <EmptyRow columns={dates.length + 1} text={t("planning.noPeople")} />
  }
  return people.map((person) => (
    <TableRow key={person.user.id} className="align-top hover:bg-transparent">
      <TableCell className="pl-4">
        <PersonCell person={person} />
      </TableCell>
      {dates.map((date) => {
        const day = person.days.find((other) => other.date === date)
        return (
          <DayTableCell key={date} date={date} plan={plan}>
            {day && (
              <PersonDay
                day={day}
                plan={plan}
                person={person}
                projectIds={projectIds}
              />
            )}
          </DayTableCell>
        )
      })}
    </TableRow>
  ))
}

function PersonCell({ person }: { person: DayPlanPerson }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate font-medium">{person.user.name}</span>
      {!person.has_schedule && (
        <span className="text-muted-foreground text-xs">
          {t("dayPlan.noSchedule")}
        </span>
      )}
      {person.unplannable.length > 0 && (
        <span className="text-muted-foreground text-xs">
          {t("dayPlan.unplannable", { count: person.unplannable.length })}
        </span>
      )}
    </div>
  )
}

function PersonDay({
  day,
  plan,
  person,
  projectIds,
}: {
  day: DayPlanDay
  plan: DayPlan
  person: DayPlanPerson
  projectIds: Set<string> | null
}) {
  const { t } = useTranslation()
  // Today, what's logged is no longer free.
  const free = Math.max(
    0,
    day.capacity_minutes -
      day.appointment_minutes -
      (day.date === plan.today ? day.logged_minutes : 0),
  )
  const planned = day.work.reduce((sum, work) => sum + work.minutes, 0)
  const shown = day.work.filter(
    (work) => projectIds === null || projectIds.has(work.project_id),
  )

  if (day.date < plan.today) {
    return (
      <p className="text-muted-foreground px-1 font-mono text-xs">
        {day.logged_minutes > 0
          ? t("dayPlan.logged", {
              duration: formatDuration(day.logged_minutes),
            })
          : "–"}
      </p>
    )
  }
  if (day.capacity_minutes === 0 && day.work.length === 0) {
    return <p className="text-muted-foreground px-1 font-mono text-xs">–</p>
  }
  return (
    <div className="flex flex-col gap-1">
      {shown.map((work) => (
        <DayCard
          key={`${work.task_id}-${work.flags.join()}`}
          work={work}
          date={day.date}
          plan={plan}
        />
      ))}
      {person.calendar && day.appointment_minutes > 0 && (
        <div className="bg-muted-foreground/30 hatched text-muted-foreground rounded-sm px-1.5 py-0.5 text-xs">
          {t("dayPlan.appointments", {
            duration: formatDuration(day.appointment_minutes),
          })}
        </div>
      )}
      <Tooltip>
        <TooltipTrigger
          render={
            <p className="text-muted-foreground px-1 text-right font-mono text-xs" />
          }
        >
          {formatDuration(planned)} / {formatDuration(free)}
        </TooltipTrigger>
        <TooltipContent>
          {t("dayPlan.loadTitle", {
            planned: formatDuration(planned),
            free: formatDuration(free),
          })}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

/** A row per project with planned work this week (in the filters), each day the cards
 *  of its tasks with who works on them. */
function ProjectRows({
  plan,
  dates,
  projectIds,
  personId,
}: {
  plan: DayPlan
  dates: string[]
  projectIds: Set<string> | null
  personId: string | undefined
}) {
  const { t } = useTranslation()
  const people = plan.people.filter(
    (person) => personId === undefined || person.user.id === personId,
  )
  const workOn = (projectId: string, date: string) =>
    people.flatMap((person) =>
      (person.days.find((day) => day.date === date)?.work ?? [])
        .filter((work) => work.project_id === projectId)
        .map((work) => ({ work, person })),
    )
  const projects = plan.projects.filter(
    (project) =>
      (projectIds === null || projectIds.has(project.id)) &&
      dates.some((date) => workOn(project.id, date).length > 0),
  )
  if (projects.length === 0) {
    return (
      <EmptyRow columns={dates.length + 1} text={t("dayPlan.noProjects")} />
    )
  }
  return projects.map((project) => (
    <TableRow key={project.id} className="align-top hover:bg-transparent">
      <TableCell className="pl-4">
        <ProjectCell project={project} />
      </TableCell>
      {dates.map((date) => {
        const work = workOn(project.id, date)
        const total = work.reduce((sum, part) => sum + part.work.minutes, 0)
        return (
          <DayTableCell key={date} date={date} plan={plan}>
            {work.length === 0 ? (
              <p className="text-muted-foreground px-1 font-mono text-xs">–</p>
            ) : (
              <div className="flex flex-col gap-1">
                {work.map(({ work: part, person }) => (
                  <DayCard
                    key={`${part.task_id}-${person.user.id}-${part.flags.join()}`}
                    work={part}
                    date={date}
                    plan={plan}
                    person={person.user.name}
                  />
                ))}
                <p className="text-muted-foreground px-1 text-right font-mono text-xs">
                  {formatDuration(total)}
                </p>
              </div>
            )}
          </DayTableCell>
        )
      })}
    </TableRow>
  ))
}

function ProjectCell({ project }: { project: WorkloadProject }) {
  return (
    <Link
      to="/projects/$projectKey"
      params={{ projectKey: project.key }}
      className="flex min-w-0 flex-col gap-0.5 hover:underline"
    >
      <span className="flex min-w-0 items-center gap-2 font-medium">
        <ProjectDot color={project.color} />
        <span className="truncate">{project.name}</span>
      </span>
      {project.customer && (
        <span className="text-muted-foreground truncate pl-4 text-xs">
          {project.customer.name}
        </span>
      )}
    </Link>
  )
}

/** A task's part of a day: its project's color, key, minutes and title (and with
 *  `person`, who works on it); ↳ when it goes on from the day before, red when overdue
 *  or after its due date, dashed for a repeat not created yet. */
function DayCard({
  work,
  date,
  plan,
  person,
}: {
  work: DayPlanWork
  date: string
  plan: DayPlan
  person?: string
}) {
  const { t } = useTranslation()
  const reasonText = useReasonText()
  const task = plan.tasks.find((candidate) => candidate.id === work.task_id)
  const project = plan.projects.find(
    (candidate) => candidate.id === work.project_id,
  )
  if (task === undefined) return null
  // Overdue as of the plan's today, like the server.
  const reason = todayReason(work, parseIsoDate(plan.today))
  // Done only after it's due: the plan's conflict on this day.
  const late =
    reason.kind !== "overdue" && work.due_date !== null && date > work.due_date
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Link to="/tasks/$taskKey" params={{ taskKey: task.key }} />}
        className={cn(
          "bg-card hover:bg-muted flex min-w-0 gap-1.5 rounded-sm border py-1 pr-1.5 pl-1 text-xs",
          reason.kind === "repeat" && "border-dashed opacity-80",
          late && "border-destructive",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "w-1 shrink-0 self-stretch rounded-full",
            project ? projectBgClass[project.color] : "bg-muted-foreground",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline justify-between gap-1">
            <span
              className={cn(
                "truncate font-mono",
                reason.kind === "overdue" || late
                  ? "text-destructive"
                  : "text-muted-foreground",
              )}
            >
              {work.continued && "↳ "}
              {task.key}
            </span>
            <span className="shrink-0 font-mono">
              {formatDuration(work.minutes)}
            </span>
          </span>
          <span className="truncate">{task.title}</span>
          {person && (
            <span className="text-muted-foreground truncate">{person}</span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-72 flex-col items-start gap-0.5">
        <span className="font-medium">
          {task.key} {task.title}
        </span>
        <span>{reasonText(reason)}</span>
        {late && <span>{t("dayPlan.late")}</span>}
        {work.continues && <span>{t("dayPlan.continues")}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

function DaysLegend() {
  const { t } = useTranslation()
  return (
    <ul className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <li>{t("dayPlan.legend.order")}</li>
      <li className="flex items-center gap-1.5">
        <span className="font-mono">↳</span>
        {t("dayPlan.legend.continued")}
      </li>
      <li className="flex items-center gap-1.5">
        <span className="bg-muted-foreground/30 hatched h-2 w-4 rounded-sm" />
        {t("dayPlan.legend.appointments")}
      </li>
      <li className="flex items-center gap-1.5">
        <span className="h-2 w-4 rounded-sm border border-dashed" />
        {t("dayPlan.legend.repeat")}
      </li>
      <li className="flex items-center gap-1.5">
        <span className="bg-destructive h-2 w-4 rounded-sm" />
        {t("dayPlan.legend.overdue")}
      </li>
      <li className="flex items-center gap-1.5">
        <span className="border-destructive h-2 w-4 rounded-sm border" />
        {t("dayPlan.legend.late")}
      </li>
      <li>{t("dayPlan.legend.load")}</li>
    </ul>
  )
}

/** The days to ask for: the week (Monday to Sunday) that contains `from`. */
export function dayPlanRange(from: string): { from: string; to: string } {
  const days = weekDays(from)
  return { from: days[0] ?? from, to: days[6] ?? from }
}
