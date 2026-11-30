import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  CopyPlusIcon,
  EllipsisIcon,
  KanbanIcon,
  LayoutTemplateIcon,
  ListIcon,
  MessagesSquareIcon,
  NotebookPenIcon,
  PaperclipIcon,
  PencilIcon,
  SquareChartGanttIcon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { errorCode } from "@/api/errors"
import type { ProjectRead } from "@/api/generated/model"
import { ViewPage } from "@/api/generated/model"
import {
  getListProjectsQueryKey,
  useGetProjectByKey,
} from "@/api/generated/projects/projects"
import { useGetMe } from "@/api/generated/users/users"
import { Page } from "@/components/Page"
import { Badge } from "@/components/ui/badge"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ProjectAllocations } from "@/features/allocations/ProjectAllocations"
import { ProjectChat } from "@/features/comments/ProjectChat"
import { CustomerLogo } from "@/features/customers/CustomerLogo"
import { NotFoundPage } from "@/features/errors/NotFoundPage"
import { ProjectFiles } from "@/features/files/ProjectFiles"
import { ProjectGithubRepos } from "@/features/github/ProjectGithubRepos"
import { openPalette } from "@/features/search/palette"
import {
  hasActiveFilters,
  type TaskFilters,
  toListParams,
} from "@/features/tasks/filters"
import { TaskBoard } from "@/features/tasks/TaskBoard"
import { TaskFilterBar } from "@/features/tasks/TaskFilterBar"
import { TaskGantt } from "@/features/tasks/TaskGantt"
import { TaskList } from "@/features/tasks/TaskList"
import { FavoriteFiltersButton } from "@/features/views/FavoriteFiltersButton"
import { useShortcuts } from "@/lib/shortcuts"
import { ProjectDot } from "./color"
import { ProjectBudget } from "./ProjectBudget"
import { ProjectFormDialog } from "./ProjectFormDialog"
import { ProjectNotes } from "./ProjectNotes"
import { ProjectOwners } from "./ProjectOwners"
import { SaveAsTemplateDialog } from "./SaveAsTemplateDialog"
import { TaskFromTemplateDialog } from "./TaskFromTemplateDialog"

export type ProjectView =
  | "list"
  | "board"
  | "chat"
  | "gantt"
  | "notes"
  | "files"

/** The Gantt chart's scale; week when unset. */
export type GanttZoom = "week" | "month"

export type ProjectSearch = TaskFilters & {
  view?: ProjectView
  zoom?: GanttZoom
}

interface ProjectPageProps {
  projectKey: string
  /** View and task filters, kept in the URL. */
  search: ProjectSearch
  onSearchChange: (search: ProjectSearch) => void
}

export function ProjectPage({
  projectKey,
  search,
  onSearchChange,
}: ProjectPageProps) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  // Copies a template's tasks into this project (not on templates themselves).
  const [templateDialog, setTemplateDialog] = useState(false)
  const [savingAsTemplate, setSavingAsTemplate] = useState(false)
  // The tab row's slot for the Gantt chart's controls (closed tasks, today, zoom).
  const [ganttTools, setGanttTools] = useState<HTMLDivElement | null>(null)
  const queryClient = useQueryClient()
  // The sidebar's project list already has this project: show it while the full fetch runs,
  // so switching projects doesn't blank the header, tabs and filters.
  const project = useGetProjectByKey(projectKey, {
    query: {
      placeholderData: () =>
        queryClient
          .getQueryData<ProjectRead[]>(getListProjectsQueryKey())
          ?.find((candidate) => candidate.key === projectKey),
    },
  })
  const me = useGetMe()
  // `c` here creates the task right in this project: only the title is left to type. Until
  // the project is loaded, and for an archived one or a template (the palette offers
  // neither), the key goes on to the global `c` (pick a project).
  useShortcuts({
    c: () => {
      const data = project.data
      if (!data || data.archived_at !== null || data.customer === null)
        return false
      openPalette({
        kind: "newTaskTitle",
        project: { ...data, customer: data.customer },
      })
    },
  })

  if (project.isPending) {
    return (
      <Page className="gap-4">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-8 w-72" />
      </Page>
    )
  }

  if (project.isError) {
    if (errorCode(project.error) === "project_not_found") {
      return (
        <NotFoundPage title={t("projects.notFound")}>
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
            <EmptyTitle>{t("projects.loadOneError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => void project.refetch()}>
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    )
  }

  const data = project.data
  const view = search.view ?? "list"
  const { view: _view, zoom: _zoom, ...filters } = search
  // The board and the Gantt chart have no status filter (the list's stays in the URL);
  // "Überfällig" still keeps them to open tasks.
  const params = toListParams(
    view === "list" ? filters : { ...filters, status: undefined },
    { meId: me.data?.id },
  )
  return (
    // Fills the screen: header, tabs and filters stay put, and each view scrolls
    // in its own area below them (full width, so the scrollbar sits at the edge).
    <main className="flex min-h-0 flex-1 flex-col">
      <Tabs
        className="min-h-0 flex-1 gap-0"
        value={view}
        onValueChange={(value: ProjectView) =>
          onSearchChange({
            ...search,
            view: value === "list" ? undefined : value,
          })
        }
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 pt-6 pb-4">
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
                  {data.customer ? (
                    <BreadcrumbLink
                      // The logo next to the name, not on a line of its own.
                      className="inline-flex items-center gap-1.5"
                      render={
                        <Link
                          to="/projects"
                          search={{ customer: data.customer.id }}
                        />
                      }
                    >
                      <CustomerLogo
                        customer={data.customer}
                        className="size-3.5"
                      />
                      {data.customer.name}
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbLink
                      render={
                        <Link to="/projects" search={{ templates: true }} />
                      }
                    >
                      {t("templates.templates")}
                    </BreadcrumbLink>
                  )}
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            {/* The breadcrumb ends at the customer: the title below is this page. */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1">
                <h1 className="flex items-center gap-2.5 text-xl font-semibold tracking-tight">
                  <ProjectDot color={data.color} className="size-2.5" />
                  {data.name}
                </h1>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("projects.actions.menu", {
                          name: data.name,
                        })}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  {/* As wide as its texts, not just the button. */}
                  <DropdownMenuContent align="start" className="w-auto">
                    <DropdownMenuItem onClick={() => setEditing(true)}>
                      <PencilIcon />
                      {t("projects.actions.edit")}
                    </DropdownMenuItem>
                    {!data.is_template && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => setTemplateDialog(true)}
                        >
                          <CopyPlusIcon />
                          {t("templates.taskFromTemplate.title")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => setSavingAsTemplate(true)}
                        >
                          <LayoutTemplateIcon />
                          {t("templates.saveAs.action")}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {data.is_template && (
                <Badge variant="secondary">
                  <LayoutTemplateIcon data-icon="inline-start" />
                  {t("templates.badge")}
                </Badge>
              )}
              {data.archived_at !== null && (
                <Badge variant="outline">{t("projects.status.archived")}</Badge>
              )}
              <ProjectBudget project={data} />
              <div className="ml-auto">
                <ProjectOwners project={data} />
              </div>
            </div>
          </header>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {/* Six views don't fit a phone with their names: there only the icons
                  (the names stay for screen readers). */}
              <TabsList>
                <TabsTrigger value="list">
                  <ListIcon />
                  <span className="max-sm:sr-only">
                    {t("projects.views.list")}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="board">
                  <KanbanIcon />
                  <span className="max-sm:sr-only">
                    {t("projects.views.board")}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="gantt">
                  <SquareChartGanttIcon />
                  <span className="max-sm:sr-only">
                    {t("projects.views.gantt")}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="chat">
                  <MessagesSquareIcon />
                  <span className="max-sm:sr-only">
                    {t("projects.views.chat")}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="notes">
                  <NotebookPenIcon />
                  <span className="max-sm:sr-only">
                    {t("projects.views.notes")}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="files">
                  <PaperclipIcon />
                  <span className="max-sm:sr-only">
                    {t("projects.views.files")}
                  </span>
                </TabsTrigger>
              </TabsList>
              {view === "gantt" && (
                <div
                  ref={setGanttTools}
                  className="flex flex-wrap items-center gap-2"
                />
              )}
            </div>
            {/* Chat and notes aren't task lists: no filters. */}
            {view !== "chat" && view !== "notes" && view !== "files" && (
              <TaskFilterBar
                filters={filters}
                onChange={(next) =>
                  onSearchChange({
                    ...next,
                    view: search.view,
                    zoom: search.zoom,
                  })
                }
                show={{
                  assignee: true,
                  status: view === "list",
                  due: true,
                  blocked: true,
                }}
                favorites={
                  // Favorites can't be saved for templates and archived projects.
                  !data.is_template &&
                  data.archived_at === null && (
                    <FavoriteFiltersButton
                      page={ViewPage.project}
                      projectId={data.id}
                      // The board and the Gantt chart have no status filter, so none
                      // is saved for them.
                      search={
                        view === "list"
                          ? { ...search, view: undefined }
                          : { ...search, view, status: undefined }
                      }
                    />
                  )
                }
              />
            )}
          </div>
        </div>
        <TabsContent
          value="list"
          className="min-h-0 overflow-y-auto"
          data-scroll-restoration-id="project-list"
        >
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 pb-6">
            <TaskList
              // Per project, so the previous rows kept during filter changes never show another
              // project's tasks. Prefixed: siblings need keys of their own, or React mixes them up.
              key={`tasks-${data.id}`}
              project={data}
              params={params}
              filtered={hasActiveFilters(filters)}
            />
            <ProjectAllocations key={`allocations-${data.id}`} project={data} />
            <ProjectGithubRepos key={`github-${data.id}`} project={data} />
          </div>
        </TabsContent>
        <TabsContent value="board" className="min-h-0 overflow-x-auto">
          <TaskBoard key={data.id} project={data} params={params} />
        </TabsContent>
        {/* Full width: the timeline uses all the room it gets, and scrolls both ways
            in its own area below the chart's toolbar. */}
        <TabsContent value="gantt" className="flex min-h-0 flex-col">
          <TaskGantt
            key={data.id}
            project={data}
            params={params}
            zoom={search.zoom ?? "week"}
            onZoomChange={(zoom) =>
              onSearchChange({
                ...search,
                zoom: zoom === "week" ? undefined : zoom,
              })
            }
            tools={ganttTools}
          />
        </TabsContent>
        <TabsContent value="chat" className="flex min-h-0 flex-col">
          <ProjectChat key={data.id} project={data} />
        </TabsContent>
        <TabsContent value="notes" className="min-h-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-6xl px-6 pb-6">
            <ProjectNotes key={data.id} project={data} />
          </div>
        </TabsContent>
        <TabsContent value="files" className="min-h-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-6xl px-6 pb-6">
            <ProjectFiles project={data} />
          </div>
        </TabsContent>
      </Tabs>

      {!data.is_template && (
        <>
          <TaskFromTemplateDialog
            open={templateDialog}
            onOpenChange={setTemplateDialog}
            projectId={data.id}
          />
          <SaveAsTemplateDialog
            open={savingAsTemplate}
            onOpenChange={setSavingAsTemplate}
            source={{ project: data }}
          />
        </>
      )}

      <ProjectFormDialog
        open={editing}
        project={data}
        onOpenChange={setEditing}
      />
    </main>
  )
}
