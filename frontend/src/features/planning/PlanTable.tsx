import { Link } from "@tanstack/react-router"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CirclePauseIcon,
  GaugeIcon,
  OctagonMinusIcon,
  RepeatIcon,
  TriangleAlertIcon,
  UserRoundPlusIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

import type {
  ProjectColor,
  TaskRef,
  UserRef,
  Workload,
  WorkloadFlag,
  WorkloadProject,
  WorkloadUnit,
} from "@/api/generated/model"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Table,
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
import { RESERVATIONS_ANCHOR } from "@/features/allocations/ProjectAllocations"
import { ProjectDot, projectBgClass } from "@/features/projects/color"
import { UserAvatar } from "@/features/tasks/Assignees"
import { CellButton } from "@/features/team/CellButton"
import type { UsageLevel } from "@/features/time/usage"
import {
  formatDayMonth,
  formatDuration,
  formatMonth,
  formatMonthLong,
  formatYear,
} from "@/lib/format"
import { cn } from "@/lib/utils"

import type { CellRef } from "./conflicts"
import { usePlanInteraction } from "./interaction"
import {
  type BarPart,
  type CellLine,
  cellLines,
  columnOf,
  NOBODY,
  type PlanTotals,
  planTotals,
  shownUnits,
  UNDATED,
  weekLabel,
  type Zoom,
} from "./planning"

/** One response, summed and looked up for the tables. */
export interface PlanData {
  workload: Workload
  zoom: Zoom
  /** The columns' days (Mondays or 1sts), without UNDATED. */
  columns: string[]
  /** The units in those columns or undated. */
  units: WorkloadUnit[]
  totals: PlanTotals
  people: Map<string, UserRef>
  projects: Map<string, WorkloadProject>
  tasks: Map<string, TaskRef>
  colors: Map<string, ProjectColor>
  /** A last column after "Ohne Fälligkeit" (the projects view's finish dates), with
   *  narrower weeks to make room for it. */
  finishColumn?: string
}

export function planData(
  workload: Workload,
  zoom: Zoom,
  columns: string[],
): PlanData {
  return {
    workload,
    zoom,
    columns,
    units: shownUnits(workload, zoom, columns),
    totals: planTotals(workload, zoom),
    people: new Map(workload.people.map(({ user }) => [user.id, user])),
    projects: new Map(
      workload.projects.map((project) => [project.id, project]),
    ),
    tasks: new Map(workload.tasks.map((task) => [task.id, task])),
    colors: new Map(
      workload.projects.map((project) => [project.id, project.color]),
    ),
  }
}

/** The units of one cell: its column, and the row's person and/or project. */
export function unitsOf(
  data: PlanData,
  column: string,
  { personId, projectId }: { personId?: string; projectId?: string },
): WorkloadUnit[] {
  return data.units.filter(
    (unit) =>
      columnOf(unit, data.zoom) === column &&
      (personId === undefined || (unit.person_id ?? NOBODY) === personId) &&
      (projectId === undefined || unit.project_id === projectId),
  )
}

// A narrow table (its own width, `@container/plan`) shows fewer weeks or months, from
// the right, each one once all columns before it fit (the name at least 9rem, weeks
// 6.5rem, months 7rem, undated 5.5rem), down to one on a phone; the undated column
// stays. The name column has no width of its own: it gets what the others leave. Such a
// column shrinks to nothing instead of leaving the table (as in TaskList), so the rows
// spanning all columns (the customer headings, the empty rows) still line up; its text
// is cut off, or it would stick out past the table's edge. Written out so Tailwind sees
// every class.
const NARROW: Record<Zoom, string[]> = {
  weeks: [
    "",
    "@max-[27.5rem]/plan:invisible @max-[27.5rem]/plan:w-0 @max-[27.5rem]/plan:p-0 @max-[27.5rem]/plan:overflow-hidden",
    "@max-[40.5rem]/plan:invisible @max-[40.5rem]/plan:w-0 @max-[40.5rem]/plan:p-0 @max-[40.5rem]/plan:overflow-hidden",
    "@max-[40.5rem]/plan:invisible @max-[40.5rem]/plan:w-0 @max-[40.5rem]/plan:p-0 @max-[40.5rem]/plan:overflow-hidden",
    "@max-[53.5rem]/plan:invisible @max-[53.5rem]/plan:w-0 @max-[53.5rem]/plan:p-0 @max-[53.5rem]/plan:overflow-hidden",
    "@max-[53.5rem]/plan:invisible @max-[53.5rem]/plan:w-0 @max-[53.5rem]/plan:p-0 @max-[53.5rem]/plan:overflow-hidden",
    "@max-[66.5rem]/plan:invisible @max-[66.5rem]/plan:w-0 @max-[66.5rem]/plan:p-0 @max-[66.5rem]/plan:overflow-hidden",
    "@max-[66.5rem]/plan:invisible @max-[66.5rem]/plan:w-0 @max-[66.5rem]/plan:p-0 @max-[66.5rem]/plan:overflow-hidden",
  ],
  months: [
    "",
    "@max-[28.5rem]/plan:invisible @max-[28.5rem]/plan:w-0 @max-[28.5rem]/plan:p-0 @max-[28.5rem]/plan:overflow-hidden",
    "@max-[35.5rem]/plan:invisible @max-[35.5rem]/plan:w-0 @max-[35.5rem]/plan:p-0 @max-[35.5rem]/plan:overflow-hidden",
    "@max-[49.5rem]/plan:invisible @max-[49.5rem]/plan:w-0 @max-[49.5rem]/plan:p-0 @max-[49.5rem]/plan:overflow-hidden",
    "@max-[49.5rem]/plan:invisible @max-[49.5rem]/plan:w-0 @max-[49.5rem]/plan:p-0 @max-[49.5rem]/plan:overflow-hidden",
  ],
}

// The same with a finish column (5rem) after the undated one, and weeks of 5.5rem (a
// project's cell holds only its hours), so the project names get more room.
const NARROW_WITH_FINISH: Record<Zoom, string[]> = {
  weeks: [
    "",
    "@max-[30.5rem]/plan:invisible @max-[30.5rem]/plan:w-0 @max-[30.5rem]/plan:p-0 @max-[30.5rem]/plan:overflow-hidden",
    "@max-[41.5rem]/plan:invisible @max-[41.5rem]/plan:w-0 @max-[41.5rem]/plan:p-0 @max-[41.5rem]/plan:overflow-hidden",
    "@max-[41.5rem]/plan:invisible @max-[41.5rem]/plan:w-0 @max-[41.5rem]/plan:p-0 @max-[41.5rem]/plan:overflow-hidden",
    "@max-[52.5rem]/plan:invisible @max-[52.5rem]/plan:w-0 @max-[52.5rem]/plan:p-0 @max-[52.5rem]/plan:overflow-hidden",
    "@max-[52.5rem]/plan:invisible @max-[52.5rem]/plan:w-0 @max-[52.5rem]/plan:p-0 @max-[52.5rem]/plan:overflow-hidden",
    "@max-[63.5rem]/plan:invisible @max-[63.5rem]/plan:w-0 @max-[63.5rem]/plan:p-0 @max-[63.5rem]/plan:overflow-hidden",
    "@max-[63.5rem]/plan:invisible @max-[63.5rem]/plan:w-0 @max-[63.5rem]/plan:p-0 @max-[63.5rem]/plan:overflow-hidden",
  ],
  months: [
    "",
    "@max-[33.5rem]/plan:invisible @max-[33.5rem]/plan:w-0 @max-[33.5rem]/plan:p-0 @max-[33.5rem]/plan:overflow-hidden",
    "@max-[40.5rem]/plan:invisible @max-[40.5rem]/plan:w-0 @max-[40.5rem]/plan:p-0 @max-[40.5rem]/plan:overflow-hidden",
    "@max-[54.5rem]/plan:invisible @max-[54.5rem]/plan:w-0 @max-[54.5rem]/plan:p-0 @max-[54.5rem]/plan:overflow-hidden",
    "@max-[54.5rem]/plan:invisible @max-[54.5rem]/plan:w-0 @max-[54.5rem]/plan:p-0 @max-[54.5rem]/plan:overflow-hidden",
  ],
}

// The finish column itself, once not even one week or month fits next to it (on a
// phone); the project page has the same date.
const NARROW_FINISH: Record<Zoom, string> = {
  weeks:
    "@max-[25rem]/plan:invisible @max-[25rem]/plan:w-0 @max-[25rem]/plan:p-0 @max-[25rem]/plan:overflow-hidden",
  months:
    "@max-[26.5rem]/plan:invisible @max-[26.5rem]/plan:w-0 @max-[26.5rem]/plan:p-0 @max-[26.5rem]/plan:overflow-hidden",
}

/** Hides a column of a narrow table. */
export function columnClass(
  zoom: Zoom,
  index: number,
  finishColumn = false,
): string {
  return (finishColumn ? NARROW_WITH_FINISH : NARROW)[zoom][index] ?? ""
}

/** Hides the finish column of a very narrow table. */
export function finishColumnClass(zoom: Zoom): string {
  return NARROW_FINISH[zoom]
}

/** The last column, "Ohne Fälligkeit": with the cells' own padding, 1rem from the edge
 *  like other tables. */
export const UNDATED_CELL_CLASS = "pr-2.5"

/** Sub-rows (and their toggles) stay collapsed on a narrow table. */
export const SUB_ROW_CLASS = "@max-3xl/plan:hidden"

/** "KW 43" or "Oktober 2026"; "Ohne Fälligkeit" for UNDATED. */
export function useColumnLabel(): (column: string, zoom: Zoom) => string {
  const { t } = useTranslation()
  return (column, zoom) =>
    column === UNDATED
      ? t("planning.undated")
      : zoom === "weeks"
        ? weekLabel(column, t)
        : formatMonthLong(column)
}

/** The table with its column headers: weeks ("KW 43" over the Monday's date) or months,
 *  then "Ohne Fälligkeit" (and the finish column, if the data has one). */
export function PlanTable({
  data,
  rowLabel,
  children,
}: {
  data: PlanData
  rowLabel: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  const finish = data.finishColumn !== undefined
  return (
    <div className="@container/plan border-y">
      <Table className="table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">{rowLabel}</TableHead>
            {data.columns.map((column, index) => (
              <TableHead
                key={column}
                className={cn(
                  "text-right",
                  "px-1.5",
                  data.zoom === "months" ? "w-28" : finish ? "w-22" : "w-26",
                  columnClass(data.zoom, index, finish),
                )}
              >
                <span className="inline-flex flex-col items-end leading-tight">
                  {data.zoom === "weeks" ? (
                    <>
                      <span>{weekLabel(column, t)}</span>
                      <span className="text-muted-foreground font-mono text-xs font-normal">
                        {formatDayMonth(column)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>{formatMonth(column)}</span>
                      <span className="text-muted-foreground font-mono text-xs font-normal">
                        {formatYear(column)}
                      </span>
                    </>
                  )}
                </span>
              </TableHead>
            ))}
            <TableHead
              className={cn(
                "w-22 pl-1.5 text-right whitespace-normal",
                finish ? "pr-1.5" : "pr-4",
              )}
            >
              {t("planning.undated")}
            </TableHead>
            {finish && (
              <TableHead
                className={cn(
                  "w-20 pr-4 pl-1.5 text-right whitespace-normal",
                  finishColumnClass(data.zoom),
                )}
              >
                {data.finishColumn}
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        {children}
      </Table>
    </div>
  )
}

/** The expand toggle of a row with sub-rows (hidden on narrow tables). */
export function RowToggle({
  expanded,
  label,
  onToggle,
}: {
  expanded: boolean
  label: string
  onToggle: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className={cn("-ml-1 shrink-0", SUB_ROW_CLASS)}
      aria-expanded={expanded}
      aria-label={label}
      onClick={onToggle}
    >
      {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
    </Button>
  )
}

/** A person's name with their avatar, or "Nicht zugewiesen". */
export function PersonName({
  data,
  personId,
}: {
  data: PlanData
  personId: string
}) {
  const { t } = useTranslation()
  const person = data.people.get(personId)
  return person ? (
    <span className="flex min-w-0 items-center gap-2">
      <UserAvatar user={person} className="size-5" />
      <span className="truncate">{person.name}</span>
    </span>
  ) : (
    <span className="text-muted-foreground flex min-w-0 items-center gap-2">
      <UserRoundPlusIcon aria-hidden className="size-4 shrink-0" />
      <span className="truncate">{t("tasks.unassigned")}</span>
    </span>
  )
}

export function ProjectName({ project }: { project: WorkloadProject }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ProjectDot color={project.color} />
      <span className="truncate">{project.name}</span>
    </span>
  )
}

// One tint per level in both modes, like the due-soon date (text stays above 9:1).
const LEVEL_TINT: Record<UsageLevel, string> = {
  ok: "",
  near: "bg-cta/20",
  over: "bg-destructive/20",
}

export function levelTint(level: UsageLevel): string {
  return LEVEL_TINT[level]
}

/** A cell's label with its level, if it isn't fine ("…, Überplant"): for screen
 *  readers, the icon inside the button doesn't count. */
export function useLevelLabel(): (label: string, level: UsageLevel) => string {
  const { t } = useTranslation()
  return (label, level) =>
    level === "over"
      ? `${label}, ${t("planning.level.over")}`
      : level === "near"
        ? `${label}, ${t("planning.level.near")}`
        : label
}

/** The icon next to an orange or red number: color is never the only sign. */
export function LevelIcon({ level }: { level: UsageLevel }) {
  const { t } = useTranslation()
  if (level === "ok") return null
  return level === "over" ? (
    <TriangleAlertIcon
      role="img"
      aria-label={t("planning.level.over")}
      className="text-destructive size-3 shrink-0"
    />
  ) : (
    <GaugeIcon
      role="img"
      aria-label={t("planning.level.near")}
      className="text-cta-hover size-3 shrink-0"
    />
  )
}

/** A thin stacked bar of a cell's minutes by project, against `scale` (the capacity, or
 *  the load once it's larger). Reserved time is hatched. */
export function StackedBar({
  parts,
  scale,
}: {
  parts: BarPart[]
  scale: number
}) {
  if (scale <= 0 || parts.length === 0) {
    return <span aria-hidden className="bg-muted block h-1.5 w-full" />
  }
  return (
    <span aria-hidden className="bg-muted flex h-1.5 w-full overflow-hidden">
      {parts.map((part) => (
        <span
          key={part.key}
          data-part={part.key}
          className={cn(
            "h-full shrink-0",
            part.color ? projectBgClass[part.color] : "bg-muted-foreground/50",
            part.reserved && "hatched",
          )}
          style={{ width: `${(part.minutes / scale) * 100}%` }}
        />
      ))}
    </span>
  )
}

/** A table cell whose number opens the work behind it: the tasks (and reservations) of
 *  the row in that column; a red one opens its conflict in the conflicts panel instead.
 *  Empty cells have nothing to open. Outlined while a suggestion changing it is
 *  hovered. */
export function PlanCell({
  data,
  index,
  cell,
  over = false,
  units,
  heading,
  label,
  className,
  showPerson = false,
  notes,
  tooltip,
  children,
}: {
  data: PlanData
  /** The column's position, to hide it on narrow tables; none for UNDATED. */
  index?: number
  /** Where the cell is: its row's person and/or project, and its column. */
  cell?: CellRef
  /** Over-planned (red): opens its conflict, if the panel has one. */
  over?: boolean
  units: WorkloadUnit[]
  /** The popover's title, e.g. "Anna · KW 43". */
  heading: string
  /** Names the cell's button for screen readers, e.g. "Anna, KW 43: 32:00 / 40:00 h". */
  label: string
  className?: string
  /** On every line of the popover (the projects view). */
  showPerson?: boolean
  /** Shown above the lines, e.g. collisions. */
  notes?: ReactNode
  /** Shown on hover, e.g. "Kollidiert mit …". */
  tooltip?: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  const interaction = usePlanInteraction()
  const cellClass = cn(
    "p-0 align-top",
    index !== undefined &&
      columnClass(data.zoom, index, data.finishColumn !== undefined),
    className,
  )
  const content = (
    <span className="flex w-full flex-col items-stretch gap-1 px-1.5 py-1.5 text-right">
      {children}
    </span>
  )
  if (units.length === 0) {
    return <TableCell className={cellClass}>{content}</TableCell>
  }
  const conflict =
    over && cell !== undefined ? interaction.conflictAt?.(cell) : undefined
  if (conflict !== undefined) {
    const button = (
      <CellButton
        className="w-full rounded-none"
        aria-label={label}
        onClick={() => interaction.openConflict?.(conflict)}
      />
    )
    return (
      <TableCell className={cellClass}>
        <Tooltip>
          <TooltipTrigger render={button}>{content}</TooltipTrigger>
          <TooltipContent className="max-w-72">
            {tooltip ?? t("planning.conflicts.show")}
          </TooltipContent>
        </Tooltip>
      </TableCell>
    )
  }
  const trigger = (
    <CellButton className="w-full rounded-none" aria-label={label} />
  )
  return (
    <TableCell className={cellClass}>
      <Popover>
        {tooltip ? (
          <Tooltip>
            <TooltipTrigger render={<PopoverTrigger render={trigger} />}>
              {content}
            </TooltipTrigger>
            <TooltipContent className="max-w-72">{tooltip}</TooltipContent>
          </Tooltip>
        ) : (
          <PopoverTrigger render={trigger}>{content}</PopoverTrigger>
        )}
        <PopoverContent align="start" className="w-80">
          <PopoverHeader>
            <PopoverTitle>{heading}</PopoverTitle>
            <PopoverDescription>
              {formatDuration(
                units.reduce((sum, unit) => sum + unit.minutes, 0),
              )}
            </PopoverDescription>
          </PopoverHeader>
          {notes}
          <CellLines
            data={data}
            lines={cellLines(units)}
            showPerson={showPerson}
          />
        </PopoverContent>
      </Popover>
    </TableCell>
  )
}

function CellLines({
  data,
  lines,
  showPerson,
}: {
  data: PlanData
  lines: CellLine[]
  showPerson: boolean
}) {
  const { t } = useTranslation()
  return (
    <ul className="-mx-1 flex max-h-80 flex-col gap-2 overflow-y-auto px-1">
      {lines.map((line) => {
        const project = data.projects.get(line.projectId)
        const person = showPerson && (
          <PersonText data={data} personId={line.personId ?? NOBODY} />
        )
        if (line.kind === "reservation") {
          return (
            <li
              key={`r-${line.projectId}-${line.personId}`}
              className="flex items-start gap-2"
            >
              {project && (
                <ProjectDot color={project.color} className="mt-1.5" />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                {project && (
                  <Link
                    to="/projects/$projectKey"
                    params={{ projectKey: project.key }}
                    hash={RESERVATIONS_ANCHOR}
                    className="truncate hover:underline"
                  >
                    {project.name}
                  </Link>
                )}
                <span className="text-muted-foreground text-xs">
                  {line.covered > 0
                    ? t("planning.reservation.covered", {
                        reserved: formatDuration(line.reserved),
                        covered: formatDuration(line.covered),
                      })
                    : t("planning.reservation.open", {
                        reserved: formatDuration(line.reserved),
                      })}
                  {person && <> · {person}</>}
                </span>
              </div>
              <span className="font-mono text-xs">
                {formatDuration(line.reserved - line.covered)}
              </span>
            </li>
          )
        }
        const task = data.tasks.get(line.taskId)
        return (
          <li
            key={`t-${line.taskId}-${line.personId}-${line.flags.includes("projected_repeat")}`}
            className="flex items-start gap-2"
          >
            {project && <ProjectDot color={project.color} className="mt-1.5" />}
            <div className="flex min-w-0 flex-1 flex-col">
              {task && (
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
              )}
              {(person || line.flags.length > 0) && (
                <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                  {person}
                  {line.flags.map((flag) => (
                    <FlagLabel key={flag} flag={flag} />
                  ))}
                </span>
              )}
            </div>
            <span className="font-mono text-xs leading-5">
              {formatDuration(line.minutes)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function PersonText({ data, personId }: { data: PlanData; personId: string }) {
  const { t } = useTranslation()
  return <span>{data.people.get(personId)?.name ?? t("tasks.unassigned")}</span>
}

const FLAG_ICONS: Record<WorkloadFlag, typeof CircleAlertIcon> = {
  overdue: CircleAlertIcon,
  no_capacity: CircleAlertIcon,
  blocked: OctagonMinusIcon,
  paused: CirclePauseIcon,
  unassigned: UserRoundPlusIcon,
  projected_repeat: RepeatIcon,
}

/** A task's flag in the popover: an icon and a word. */
export function FlagLabel({ flag }: { flag: WorkloadFlag }) {
  const { t } = useTranslation()
  const labels: Record<WorkloadFlag, string> = {
    overdue: t("planning.flags.overdue"),
    no_capacity: t("planning.flags.noCapacity"),
    blocked: t("planning.flags.blocked"),
    paused: t("planning.flags.paused"),
    unassigned: t("planning.flags.unassigned"),
    projected_repeat: t("planning.flags.projected"),
  }
  const Icon = FLAG_ICONS[flag]
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1",
        (flag === "overdue" || flag === "no_capacity") && "text-destructive",
      )}
    >
      <Icon aria-hidden className="size-3" />
      {labels[flag]}
    </span>
  )
}
