import { Fragment, useState } from "react"
import { useTranslation } from "react-i18next"

import { Hint } from "@/components/Hint"
import { TableBody, TableCell, TableRow } from "@/components/ui/table"
import { formatDuration } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  LevelIcon,
  levelTint,
  PersonName,
  PlanCell,
  type PlanData,
  PlanTable,
  ProjectName,
  RowToggle,
  StackedBar,
  SUB_ROW_CLASS,
  UNDATED_CELL_CLASS,
  unitsOf,
  useColumnLabel,
  useLevelLabel,
} from "./PlanTable"
import {
  barParts,
  loadLabel,
  loadLevel,
  NOBODY,
  projectsOf,
  UNDATED,
} from "./planning"

/** Who is overloaded: a row per active person (and one for work nobody has yet), each
 *  cell their planned hours against their capacity, expandable to their projects.
 *  Filters hide rows, never change a number: a person's load is always all of it. */
export function PeopleView({
  data,
  projectIds,
  personId,
}: {
  data: PlanData
  /** Only people with work in these projects, and only these sub-rows; null: all. */
  projectIds: Set<string> | null
  /** Only this person's row. */
  personId?: string
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const order = data.workload.projects.map((project) => project.id)
  const inFilter = (projectId: string) =>
    projectIds === null || projectIds.has(projectId)

  const rows = [...data.workload.people.map(({ user }) => user.id), NOBODY]
    .map((id) => ({
      id,
      projects: projectsOf(data.units, id, order).filter(inFilter),
    }))
    .filter(({ id, projects }) => {
      if (personId !== undefined) return id === personId
      if (projectIds !== null) return projects.length > 0
      // Nobody's row only when there's something to see.
      return (
        id !== NOBODY ||
        projects.length > 0 ||
        data.workload.unassigned_unestimated_count > 0
      )
    })

  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <PlanTable data={data} rowLabel={t("team.person")}>
      <TableBody>
        {rows.length === 0 && (
          <TableRow className="hover:bg-transparent">
            <TableCell
              colSpan={data.columns.length + 2}
              className="text-muted-foreground py-6 text-center"
            >
              {t("planning.noPeople")}
            </TableCell>
          </TableRow>
        )}
        {rows.map(({ id, projects }) => (
          <Fragment key={id}>
            <PersonRow
              data={data}
              personId={id}
              projects={projects}
              expanded={expanded.has(id)}
              onToggle={() => toggle(id)}
            />
            {expanded.has(id) &&
              projects.map((projectId) => (
                <ProjectSubRow
                  key={projectId}
                  data={data}
                  personId={id}
                  projectId={projectId}
                />
              ))}
          </Fragment>
        ))}
      </TableBody>
    </PlanTable>
  )
}

function PersonRow({
  data,
  personId,
  projects,
  expanded,
  onToggle,
}: {
  data: PlanData
  personId: string
  /** Their projects in the row's order (most minutes first). */
  projects: string[]
  expanded: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  const columnLabel = useColumnLabel()
  const levelLabel = useLevelLabel()
  const person = data.workload.people.find(({ user }) => user.id === personId)
  const name = person?.user.name ?? t("tasks.unassigned")
  const unestimated = person
    ? person.unestimated_count
    : data.workload.unassigned_unestimated_count
  // The bar's colors follow all their projects, filtered or not.
  const barOrder = projectsOf(
    data.units,
    personId,
    data.workload.projects.map((project) => project.id),
  )

  return (
    <TableRow>
      <TableCell className="pl-4">
        <div className="flex items-start gap-1">
          {projects.length > 0 ? (
            <RowToggle
              expanded={expanded}
              label={t(
                expanded
                  ? "planning.collapseProjects"
                  : "planning.expandProjects",
                { name },
              )}
              onToggle={onToggle}
            />
          ) : (
            <span className={cn("w-6 shrink-0", SUB_ROW_CLASS)} />
          )}
          <div className="flex min-w-0 flex-col gap-0.5">
            <PersonName data={data} personId={personId} />
            {person && !person.has_schedule && (
              <span className="text-muted-foreground truncate text-xs">
                {t("schedule.notSet")}
              </span>
            )}
            {unestimated > 0 && (
              <Hint
                label={t("planning.unestimatedTasks", { count: unestimated })}
              >
                <span className="text-muted-foreground truncate text-xs">
                  {t("planning.unestimated", { count: unestimated })}
                </span>
              </Hint>
            )}
          </div>
        </div>
      </TableCell>
      {data.columns.map((column, index) => {
        const units = unitsOf(data, column, { personId })
        const load = data.totals.person(personId, column)
        const heading = `${name} · ${columnLabel(column, data.zoom)}`
        if (!person) {
          return (
            <PlanCell
              key={column}
              data={data}
              index={index}
              cell={{ personId, column }}
              units={units}
              heading={heading}
              label={`${name}, ${columnLabel(column, data.zoom)}: ${formatDuration(load)}`}
            >
              <Hours minutes={load} />
            </PlanCell>
          )
        }
        const capacity = data.totals.capacity(personId, column)
        const level = loadLevel(load, capacity)
        return (
          <PlanCell
            key={column}
            data={data}
            index={index}
            cell={{ personId, column }}
            over={level === "over"}
            units={units}
            heading={heading}
            label={levelLabel(
              `${name}, ${columnLabel(column, data.zoom)}: ${loadLabel(load, capacity)}`,
              level,
            )}
            className={levelTint(level)}
          >
            <span
              className={cn(
                "font-mono text-xs whitespace-nowrap",
                load === 0 && "text-muted-foreground",
              )}
            >
              {load === 0 && capacity === 0 ? "–" : loadLabel(load, capacity)}
            </span>
            <span className="flex items-center gap-1">
              <LevelIcon level={level} />
              <StackedBar
                parts={barParts(units, barOrder, data.colors)}
                scale={Math.max(load, capacity)}
              />
            </span>
          </PlanCell>
        )
      })}
      <PlanCell
        data={data}
        cell={{ personId, column: UNDATED }}
        units={unitsOf(data, UNDATED, { personId })}
        heading={`${name} · ${columnLabel(UNDATED, data.zoom)}`}
        label={`${name}, ${columnLabel(UNDATED, data.zoom)}: ${formatDuration(data.totals.person(personId, UNDATED))}`}
        className={UNDATED_CELL_CLASS}
      >
        <Hours minutes={data.totals.person(personId, UNDATED)} />
      </PlanCell>
    </TableRow>
  )
}

/** One project of a person: only that project's hours. */
function ProjectSubRow({
  data,
  personId,
  projectId,
}: {
  data: PlanData
  personId: string
  projectId: string
}) {
  const { t } = useTranslation()
  const columnLabel = useColumnLabel()
  const project = data.projects.get(projectId)
  const person = data.people.get(personId)
  const name = `${project?.name ?? ""} (${person?.name ?? t("tasks.unassigned")})`
  return (
    <TableRow className={cn("bg-muted/30", SUB_ROW_CLASS)}>
      <TableCell className="pl-11">
        {project && <ProjectName project={project} />}
      </TableCell>
      {[...data.columns, UNDATED].map((column, index) => {
        const minutes = data.totals.personProject(personId, projectId, column)
        return (
          <PlanCell
            key={column}
            data={data}
            index={column === UNDATED ? undefined : index}
            cell={{ personId, projectId, column }}
            className={column === UNDATED ? UNDATED_CELL_CLASS : undefined}
            units={unitsOf(data, column, { personId, projectId })}
            heading={`${project?.name ?? ""} · ${columnLabel(column, data.zoom)}`}
            label={`${name}, ${columnLabel(column, data.zoom)}: ${formatDuration(minutes)}`}
          >
            <Hours minutes={minutes} />
          </PlanCell>
        )
      })}
    </TableRow>
  )
}

/** Planned hours, or a dash for none. */
export function Hours({ minutes }: { minutes: number }) {
  return minutes === 0 ? (
    <span className="text-muted-foreground font-mono text-xs">–</span>
  ) : (
    <span className="font-mono text-xs whitespace-nowrap">
      {formatDuration(minutes)}
    </span>
  )
}
