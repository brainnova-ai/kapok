import { keepPreviousData } from "@tanstack/react-query"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { errorCode, useApiErrorMessage } from "@/api/errors"
import type { Workload, WorkloadProject } from "@/api/generated/model"
import {
  useGetDayPlan,
  useGetWorkload,
  useGetWorkloadConflicts,
} from "@/api/generated/workload/workload"
import { Page } from "@/components/Page"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DelayedMascotLoader } from "@/features/mascot/MascotLoader"
import { ProjectDot, projectBgClass } from "@/features/projects/color"
import { shiftMonth, shiftWeek } from "@/features/team/calendar"
import { isoWeek, today, weekDays } from "@/lib/dates"
import { formatDayMonth, formatMonthLong } from "@/lib/format"
import { cn } from "@/lib/utils"

import { ConflictsPanel, ConflictsTabLabel } from "./ConflictsPanel"
import { conflictAt, conflictCount, conflictKey } from "./conflicts"
import { DataQuality } from "./DataQuality"
import { DaysView, dayPlanRange } from "./DaysView"
import { type PlanInteraction, PlanInteractionContext } from "./interaction"
import { PeopleView } from "./PeopleView"
import { LevelIcon, levelTint, planData } from "./PlanTable"
import { ProjectsView } from "./ProjectsView"
import {
  type Axis,
  firstColumn,
  keepSameZoom,
  type PlanningSearch,
  personFilter,
  planColumns,
  projectFilter,
  workloadParams,
  type Zoom,
} from "./planning"

const ALL = "all"

/** Does the work fit: the open tasks' remaining work spread over the coming weeks or
 *  months, per person or per project, against everyone's capacity. */
export function PlanningPage({
  search,
  onSearchChange,
}: {
  search: PlanningSearch
  onSearchChange: (search: PlanningSearch) => void
}) {
  const { t } = useTranslation()
  const errorMessage = useApiErrorMessage()
  // The second level: people or projects as rows, or the conflicts instead.
  const tab = search.axis ?? "people"
  const axis: Axis = tab === "projects" ? "projects" : "people"
  const showConflicts = tab === "conflicts"
  // "Tage" shows the day plan of one week; the rest of the page is the weekly plan's.
  const days = search.zoom === "days"
  const zoom: Zoom = search.zoom === "months" ? "months" : "weeks"
  const from = search.from ?? today()
  const columns = planColumns(zoom, from)
  // Also in "Tage": its conflicts count and tab are the weeks' from this one on.
  const workload = useGetWorkload(workloadParams(zoom, from), {
    query: { placeholderData: keepSameZoom(zoom) },
  })
  const range = dayPlanRange(from)
  const dayPlan = useGetDayPlan(
    { date_from: range.from, date_to: range.to },
    { query: { placeholderData: keepPreviousData, enabled: days } },
  )
  // The plan has its conflicts for the count and the red cells; the suggestions take
  // the server a while, so they load only on the conflicts tab.
  const conflicts = useGetWorkloadConflicts(workloadParams(zoom, from), {
    query: { placeholderData: keepSameZoom(zoom), enabled: showConflicts },
  })
  // What the plan has of the filters in the URL: unknown ones show everything.
  const shown = days ? dayPlan.data : workload.data
  const projectIds = projectFilter(shown, search.project)
  const personId = personFilter(shown, search.person)
  // A link can open the conflicts (?conflicts=true): the tab, without the parameter.
  useEffect(() => {
    if (search.conflicts) {
      onSearchChange({ ...search, axis: "conflicts", conflicts: undefined })
    }
  }, [search, onSearchChange])
  const [focus, setFocus] = useState<{ key: string; at: number } | null>(null)
  const change = (next: Partial<PlanningSearch>) =>
    onSearchChange({ ...search, ...next })

  const interaction: PlanInteraction = {
    conflictAt: (cell) => {
      const conflict = conflictAt(workload.data, cell, zoom)
      return conflict && conflictKey(conflict)
    },
    openConflict: (key) => {
      change({ axis: "conflicts" })
      setFocus({ key, at: Date.now() })
    },
  }

  return (
    <Page>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">
          {t("planning.title")}
        </h1>
        <p className="text-muted-foreground text-sm">
          {t("planning.subtitle")}
        </p>
      </header>

      {/* Two levels: the time scale (and where in time), then what's shown of it. The
          filters go right, or on a line of their own at the left when there's no room. */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Tabs
              value={days ? "days" : zoom}
              onValueChange={(next) => {
                if (next === "days")
                  change({
                    zoom: next,
                    from: search.from && firstColumn("weeks", search.from),
                  })
                if (next === "weeks" || next === "months")
                  change({
                    zoom: next === "weeks" ? undefined : next,
                    // The first week or month of what's shown stays in view.
                    from: search.from && firstColumn(next, search.from),
                  })
              }}
            >
              <TabsList aria-label={t("planning.zoom")}>
                <TabsTrigger value="days">{t("planning.dayView")}</TabsTrigger>
                <TabsTrigger value="weeks">{t("planning.weeks")}</TabsTrigger>
                <TabsTrigger value="months">{t("planning.months")}</TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="flex flex-wrap items-center gap-2">
              <Navigation
                zoom={zoom}
                days={days}
                columns={columns}
                onChange={(next) => change({ from: next })}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ProjectFilter
              projects={shown?.projects ?? []}
              value={projectIds}
              onChange={(project) => change({ project })}
            />
            <PersonFilter
              people={(shown?.people ?? []).map(({ user }) => user)}
              value={personId}
              onChange={(person) => change({ person })}
            />
          </div>
        </div>
        <Tabs
          className="border-b"
          value={tab}
          onValueChange={(next) => {
            if (
              next === "people" ||
              next === "projects" ||
              next === "conflicts"
            )
              change({ axis: next === "people" ? undefined : next })
          }}
        >
          <TabsList variant="line" aria-label={t("planning.axis")}>
            <TabsTrigger value="people">{t("planning.people")}</TabsTrigger>
            <TabsTrigger value="projects">{t("planning.projects")}</TabsTrigger>
            <TabsTrigger
              value="conflicts"
              aria-label={t("planning.conflicts.count", {
                count: conflictCount(workload.data),
              })}
            >
              <ConflictsTabLabel conflicts={workload.data} />
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {days && !showConflicts ? (
        dayPlan.isPending ? (
          <DelayedMascotLoader label={t("mascot.loading.planning")}>
            <Skeleton className="h-64 w-full" />
          </DelayedMascotLoader>
        ) : dayPlan.isError ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>{t("planning.loadError")}</EmptyTitle>
              {errorCode(dayPlan.error) === "workload_date_out_of_range" && (
                <EmptyDescription>
                  {errorMessage(dayPlan.error)}
                </EmptyDescription>
              )}
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" onClick={() => void dayPlan.refetch()}>
                {t("actions.retry")}
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <DaysView
            plan={dayPlan.data}
            axis={axis}
            projectIds={projectIds}
            personId={personId}
          />
        )
      ) : workload.isPending ? (
        <DelayedMascotLoader label={t("mascot.loading.planning")}>
          <Skeleton className="h-64 w-full" />
        </DelayedMascotLoader>
      ) : workload.isError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("planning.loadError")}</EmptyTitle>
            {/* Weeks too far away: say so (the navigation leads back). */}
            {errorCode(workload.error) === "workload_date_out_of_range" && (
              <EmptyDescription>
                {errorMessage(workload.error)}
              </EmptyDescription>
            )}
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => void workload.refetch()}>
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : showConflicts ? (
        <section
          aria-label={t("planning.conflicts.title")}
          className="flex max-w-3xl flex-col gap-3"
        >
          <p className="text-muted-foreground text-sm">
            {t("planning.conflicts.description")}
          </p>
          <ConflictsPanel
            query={conflicts}
            data={planData(workload.data, zoom, columns)}
            focus={focus}
          />
        </section>
      ) : (
        <PlanInteractionContext value={interaction}>
          <PlanBody
            workload={workload.data}
            axis={axis}
            zoom={zoom}
            columns={columns}
            projectIds={projectIds}
            personId={personId}
          />
        </PlanInteractionContext>
      )}
    </Page>
  )
}

function PlanBody({
  workload,
  axis,
  zoom,
  columns,
  projectIds,
  personId,
}: {
  workload: Workload
  axis: Axis
  zoom: Zoom
  columns: string[]
  /** Only these projects; null: all. */
  projectIds: Set<string> | null
  /** Only this person; undefined: everyone. */
  personId: string | undefined
}) {
  const data = planData(workload, zoom, columns)
  return (
    <div className="flex flex-col gap-6">
      <DataQuality workload={workload} />
      {axis === "people" ? (
        <PeopleView data={data} projectIds={projectIds} personId={personId} />
      ) : (
        <ProjectsView data={data} projectIds={projectIds} personId={personId} />
      )}
      <Legend />
    </div>
  )
}

/** Earlier and later weeks or months, the range shown, and back to now. */
function Navigation({
  zoom,
  days,
  columns,
  onChange,
}: {
  zoom: Zoom
  /** "Tage": one week at a time. */
  days: boolean
  columns: string[]
  /** `undefined` goes back to today. */
  onChange: (from: string | undefined) => void
}) {
  const { t } = useTranslation()
  const [first = today(), last = first] = [columns[0], columns.at(-1)]
  const current = firstColumn(zoom, today())
  const shift = (offset: number) =>
    zoom === "weeks" ? shiftWeek(first, offset) : shiftMonth(first, offset)
  return (
    <>
      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={
            zoom === "weeks" ? t("team.previousWeek") : t("team.previousMonth")
          }
          onClick={() => onChange(shift(-1))}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={
            zoom === "weeks" ? t("team.nextWeek") : t("team.nextMonth")
          }
          onClick={() => onChange(shift(1))}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      <span className="text-sm font-semibold">
        {days
          ? t("planning.daysRange", {
              week: isoWeek(first),
              from: formatDayMonth(weekDays(first)[0] ?? first),
              to: formatDayMonth(weekDays(first)[6] ?? first),
            })
          : zoom === "weeks"
            ? t("planning.weeksRange", {
                from: isoWeek(first),
                to: isoWeek(last),
              })
            : t("planning.monthsRange", {
                from: formatMonthLong(first),
                to: formatMonthLong(last),
              })}
      </span>
      {first !== current && (
        <Button variant="ghost" size="sm" onClick={() => onChange(undefined)}>
          {zoom === "weeks" ? t("team.thisWeek") : t("team.thisMonth")}
        </Button>
      )}
    </>
  )
}

/** Several projects to show (like the reports' filters); none means all. */
function ProjectFilter({
  projects,
  value,
  onChange,
}: {
  projects: WorkloadProject[]
  /** The selected projects' ids; null: all. */
  value: Set<string> | null
  /** The selected projects' keys, comma-separated. */
  onChange: (value: string | undefined) => void
}) {
  const { t } = useTranslation()
  const selected = projects.filter((project) => value?.has(project.id))
  return (
    <Combobox
      multiple
      items={projects}
      value={selected}
      onValueChange={(next: WorkloadProject[]) =>
        onChange(
          next.length === 0
            ? undefined
            : next.map((project) => project.key).join(","),
        )
      }
      itemToStringLabel={(project: WorkloadProject) => project.name}
      isItemEqualToValue={(a: WorkloadProject, b: WorkloadProject) =>
        a.id === b.id
      }
    >
      <ComboboxTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="w-44 justify-between font-normal"
            aria-label={t("planning.projectFilter")}
          />
        }
      >
        <span className="truncate">
          {selected.length === 0
            ? t("planning.allProjects")
            : selected.length === 1
              ? selected[0]?.name
              : t("planning.someProjects", { count: selected.length })}
        </span>
      </ComboboxTrigger>
      <ComboboxContent className="w-64">
        <ComboboxInput
          showTrigger={false}
          placeholder={t("planning.searchProjects")}
        />
        <ComboboxEmpty>{t("planning.noProjectsFound")}</ComboboxEmpty>
        <ComboboxList>
          {(project: WorkloadProject) => (
            <ComboboxItem key={project.id} value={project}>
              <ProjectDot color={project.color} />
              <span className="truncate">{project.name}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

/** One person to show, or everyone. */
function PersonFilter({
  people,
  value,
  onChange,
}: {
  people: { id: string; name: string }[]
  value: string | undefined
  onChange: (value: string | undefined) => void
}) {
  const { t } = useTranslation()
  const items = [
    { value: ALL, label: t("planning.allPeople") },
    ...people.map((person) => ({ value: person.id, label: person.name })),
  ]
  return (
    <Select
      items={items}
      value={value ?? ALL}
      onValueChange={(next) => {
        if (next !== null) onChange(next === ALL ? undefined : next)
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-40"
        aria-label={t("planning.personFilter")}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function Legend() {
  const { t } = useTranslation()
  const swatch = "h-1.5 w-4 shrink-0"
  return (
    <ul className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <li className="flex items-center gap-1.5">
        <span className="flex">
          <span className={cn(swatch, projectBgClass.teal)} />
          <span className={cn(swatch, projectBgClass.orange)} />
        </span>
        {t("planning.legend.projects")}
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, projectBgClass.teal, "hatched")} />
        {t("planning.legend.reserved")}
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, "bg-muted-foreground/50")} />
        {t("planning.legend.others")}
      </li>
      <li className="flex items-center gap-1.5">
        <span
          className={cn(
            "flex size-4 items-center justify-center rounded-sm",
            levelTint("near"),
          )}
        >
          <LevelIcon level="near" />
        </span>
        {t("planning.legend.near")}
      </li>
      <li className="flex items-center gap-1.5">
        <span
          className={cn(
            "flex size-4 items-center justify-center rounded-sm",
            levelTint("over"),
          )}
        >
          <LevelIcon level="over" />
        </span>
        {t("planning.legend.over")}
      </li>
    </ul>
  )
}
