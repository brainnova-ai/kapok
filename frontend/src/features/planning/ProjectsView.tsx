import { useNavigate } from "@tanstack/react-router"
import { FolderOpenIcon, PlusIcon, TriangleAlertIcon } from "lucide-react"
import { Fragment, type ReactNode, useState } from "react"
import { useTranslation } from "react-i18next"

import type { WorkloadProject } from "@/api/generated/model"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  TableBody,
  TableCell,
  TableFooter,
  TableRow,
} from "@/components/ui/table"
import { AllocationFormDialog } from "@/features/allocations/AllocationFormDialog"
import { formatDuration } from "@/lib/format"
import { cn } from "@/lib/utils"

import { finishShort, type ProjectFinish, useProjectFinishes } from "./forecast"
import { Hours } from "./PeopleView"
import {
  columnClass,
  finishColumnClass,
  LevelIcon,
  levelTint,
  PersonName,
  PlanCell,
  type PlanData,
  PlanTable,
  ProjectName,
  RowToggle,
  SUB_ROW_CLASS,
  unitsOf,
  useColumnLabel,
  useLevelLabel,
} from "./PlanTable"
import {
  type Collision,
  collisions,
  loadLabel,
  loadLevel,
  NOBODY,
  peopleOf,
  UNDATED,
} from "./planning"

/** What each project needs, and whether the team has it: a row per project with work or
 *  a reservation (under its customer), expandable to its people, and when its open work
 *  would be done; at the bottom the team's demand, capacity and what's free. Filters hide
 *  rows, never change a number. */
export function ProjectsView({
  data: plan,
  projectIds,
  personId,
}: {
  data: PlanData
  /** Only these projects; null: all. */
  projectIds: Set<string> | null
  /** Only projects this person works on, and only their sub-row. */
  personId?: string
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const data: PlanData = { ...plan, finishColumn: t("forecast.finishColumn") }
  const finishes = useProjectFinishes()
  const personIds = data.workload.people.map(({ user }) => user.id)

  const rows = data.workload.projects
    .filter((project) => projectIds === null || projectIds.has(project.id))
    .map((project) => ({
      project,
      people: peopleOf(data.units, project.id, personIds).filter(
        (id) => personId === undefined || id === personId,
      ),
    }))
    .filter(({ people }) => personId === undefined || people.length > 0)
  // Under their customer, in the response's order (customer, then name).
  const groups: { name: string; rows: typeof rows }[] = []
  for (const row of rows) {
    const name = row.project.customer?.name ?? ""
    const last = groups.at(-1)
    if (last && last.name === name) last.rows.push(row)
    else groups.push({ name, rows: [row] })
  }

  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <PlanTable data={data} rowLabel={t("planning.project")}>
      <TableBody>
        {rows.length === 0 && (
          <TableRow className="hover:bg-transparent">
            <TableCell
              colSpan={data.columns.length + 3}
              className="text-muted-foreground py-6 text-center"
            >
              {t("planning.noProjects")}
            </TableCell>
          </TableRow>
        )}
        {groups.map((group) => (
          <Fragment key={group.name}>
            <TableRow className="hover:bg-transparent">
              <TableCell
                colSpan={data.columns.length + 3}
                className="text-muted-foreground pt-3 pb-1 pl-4 text-xs font-medium"
              >
                {group.name}
              </TableCell>
            </TableRow>
            {group.rows.map(({ project, people }) => (
              <Fragment key={project.id}>
                <ProjectRow
                  data={data}
                  project={project}
                  finish={finishes?.get(project.id)}
                  hasPeople={people.length > 0}
                  expanded={expanded.has(project.id)}
                  onToggle={() => toggle(project.id)}
                />
                {expanded.has(project.id) &&
                  people.map((id) => (
                    <PersonSubRow
                      key={id}
                      data={data}
                      project={project}
                      personId={id}
                    />
                  ))}
              </Fragment>
            ))}
          </Fragment>
        ))}
      </TableBody>
      <TeamRows data={data} />
    </PlanTable>
  )
}

function ProjectRow({
  data,
  project,
  finish,
  hasPeople,
  expanded,
  onToggle,
}: {
  data: PlanData
  project: WorkloadProject
  /** None: no open, estimated work (or the forecast isn't there yet). */
  finish: ProjectFinish | undefined
  hasPeople: boolean
  expanded: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  const columnLabel = useColumnLabel()
  const collisionText = useCollisionText(data)
  const navigate = useNavigate()
  const [reserving, setReserving] = useState(false)
  return (
    <TableRow>
      <TableCell className="pl-4">
        <div className="flex items-center gap-1">
          {hasPeople ? (
            <RowToggle
              expanded={expanded}
              label={t(
                expanded ? "planning.collapsePeople" : "planning.expandPeople",
                { name: project.name },
              )}
              onToggle={onToggle}
            />
          ) : (
            <span className={cn("w-6 shrink-0", SUB_ROW_CLASS)} />
          )}
          {/* The row menu opens from the name: the column has no room for another
              button next to it. Its first item goes where a click on a name usually
              does. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  className="-ml-1 min-w-0 shrink justify-start px-1 text-sm font-normal"
                  aria-label={t("projects.actions.menu", {
                    name: project.name,
                  })}
                />
              }
            >
              <ProjectName project={project} />
            </DropdownMenuTrigger>
            {/* As wide as its texts, not just the (shortened) name. */}
            <DropdownMenuContent align="start" className="w-auto">
              <DropdownMenuItem
                onClick={() =>
                  void navigate({
                    to: "/projects/$projectKey",
                    params: { projectKey: project.key },
                  })
                }
              >
                <FolderOpenIcon />
                {t("projects.actions.open")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setReserving(true)}>
                <PlusIcon />
                {t("allocations.add")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <AllocationFormDialog
            open={reserving}
            onOpenChange={setReserving}
            project={project}
          />
        </div>
      </TableCell>
      {[...data.columns, UNDATED].map((column, index) => {
        const minutes = data.totals.project(project.id, column)
        const hits = collisions(
          data.units,
          data.totals,
          data.zoom,
          project.id,
          column,
        )
        const label = `${project.name}, ${columnLabel(column, data.zoom)}: ${formatDuration(minutes)}`
        const texts = hits.map(collisionText)
        return (
          <PlanCell
            key={column}
            data={data}
            index={column === UNDATED ? undefined : index}
            cell={{ projectId: project.id, column }}
            over={hits.length > 0}
            units={unitsOf(data, column, { projectId: project.id })}
            heading={`${project.name} · ${columnLabel(column, data.zoom)}`}
            label={hits.length > 0 ? `${label}. ${texts.join(" ")}` : label}
            className={cn(hits.length > 0 && levelTint("over"))}
            showPerson
            tooltip={hits.length > 0 ? texts.join(" ") : undefined}
            notes={
              hits.length > 0 && (
                <ul className="text-destructive flex flex-col gap-1 text-xs">
                  {texts.map((text) => (
                    <li key={text} className="flex items-start gap-1.5">
                      <TriangleAlertIcon
                        aria-hidden
                        className="mt-0.5 size-3 shrink-0"
                      />
                      {text}
                    </li>
                  ))}
                </ul>
              )
            }
          >
            <span className="flex items-center justify-end gap-1">
              <LevelIcon level={hits.length > 0 ? "over" : "ok"} />
              <Hours minutes={minutes} />
            </span>
          </PlanCell>
        )
      })}
      <TableCell
        className={cn(
          "py-1.5 pr-4 pl-1.5 text-right align-top font-mono text-xs whitespace-normal",
          finishColumnClass(data.zoom),
        )}
      >
        {finish ? (
          finishShort(finish, t)
        ) : (
          <span className="text-muted-foreground">–</span>
        )}
      </TableCell>
    </TableRow>
  )
}

/** "Kollidiert mit Intranet bei Anna (52:00 / 40:00 h)" */
function useCollisionText(data: PlanData): (collision: Collision) => string {
  const { t } = useTranslation()
  return (collision) => {
    const person = data.people.get(collision.personId)?.name ?? ""
    const load = loadLabel(collision.load, collision.capacity)
    const others = collision.otherProjectIds
      .map((id) => data.projects.get(id)?.name)
      .filter(Boolean)
    return others.length > 0
      ? t("planning.collision", { projects: others.join(", "), person, load })
      : t("planning.overbooked", { person, load })
  }
}

/** One person on a project: their hours on it, red where their whole load is too much. */
function PersonSubRow({
  data,
  project,
  personId,
}: {
  data: PlanData
  project: WorkloadProject
  personId: string
}) {
  const { t } = useTranslation()
  const columnLabel = useColumnLabel()
  const levelLabel = useLevelLabel()
  const name = data.people.get(personId)?.name ?? t("tasks.unassigned")
  return (
    <TableRow className={cn("bg-muted/30", SUB_ROW_CLASS)}>
      <TableCell className="pl-11">
        <PersonName data={data} personId={personId} />
      </TableCell>
      {[...data.columns, UNDATED].map((column, index) => {
        const minutes = data.totals.personProject(personId, project.id, column)
        const over =
          personId !== NOBODY &&
          column !== UNDATED &&
          minutes > 0 &&
          loadLevel(
            data.totals.person(personId, column),
            data.totals.capacity(personId, column),
          ) === "over"
        return (
          <PlanCell
            key={column}
            data={data}
            index={column === UNDATED ? undefined : index}
            cell={{ personId, projectId: project.id, column }}
            over={over}
            units={unitsOf(data, column, { personId, projectId: project.id })}
            heading={`${project.name} · ${name} · ${columnLabel(column, data.zoom)}`}
            label={levelLabel(
              `${project.name}, ${name}, ${columnLabel(column, data.zoom)}: ${formatDuration(minutes)}`,
              over ? "over" : "ok",
            )}
            className={cn(over && levelTint("over"))}
          >
            <span className="flex items-center justify-end gap-1">
              <LevelIcon level={over ? "over" : "ok"} />
              <Hours minutes={minutes} />
            </span>
          </PlanCell>
        )
      })}
      <TableCell className={finishColumnClass(data.zoom)} />
    </TableRow>
  )
}

/** The bottom line: all planned work (every project and nobody's), the team's capacity,
 *  and what's left, with the usual levels. */
function TeamRows({ data }: { data: PlanData }) {
  const { t } = useTranslation()
  const dash = <span className="text-muted-foreground">–</span>
  const finish = <TableCell className={finishColumnClass(data.zoom)} />
  const cells = (render: (column: string) => ReactNode) =>
    data.columns.map((column, index) => (
      <TableCell
        key={column}
        className={cn(
          "px-1.5 text-right font-mono text-xs",
          columnClass(data.zoom, index, data.finishColumn !== undefined),
        )}
      >
        {render(column)}
      </TableCell>
    ))
  return (
    <TableFooter>
      <TableRow>
        <TableCell className="pl-4 font-medium">
          {t("planning.demand")}
        </TableCell>
        {cells((column) => formatDuration(data.totals.demand(column)))}
        <TableCell className="px-1.5 text-right font-mono text-xs">
          {formatDuration(data.totals.demand(UNDATED))}
        </TableCell>
        {finish}
      </TableRow>
      <TableRow>
        <TableCell className="pl-4 font-medium">
          {t("planning.teamCapacity")}
        </TableCell>
        {cells((column) => formatDuration(data.totals.teamCapacity(column)))}
        <TableCell className="px-1.5 text-right">{dash}</TableCell>
        {finish}
      </TableRow>
      <TableRow>
        <TableCell className="pl-4 font-semibold">
          {t("planning.free")}
        </TableCell>
        {data.columns.map((column, index) => {
          const demand = data.totals.demand(column)
          const capacity = data.totals.teamCapacity(column)
          const level = loadLevel(demand, capacity)
          return (
            <TableCell
              key={column}
              className={cn(
                "px-1.5 text-right font-mono text-xs font-semibold",
                columnClass(data.zoom, index, data.finishColumn !== undefined),
                levelTint(level),
              )}
            >
              <span className="flex items-center justify-end gap-1">
                <LevelIcon level={level} />
                {formatDuration(capacity - demand)}
              </span>
            </TableCell>
          )
        })}
        <TableCell className="px-1.5 text-right">{dash}</TableCell>
        {finish}
      </TableRow>
    </TableFooter>
  )
}
