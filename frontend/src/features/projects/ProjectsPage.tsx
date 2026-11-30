import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CopyPlusIcon,
  EllipsisIcon,
  FolderKanbanIcon,
  LayoutTemplateIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react"
import { Fragment, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import { useListCustomers } from "@/api/generated/customers/customers"
import type { ProjectRead } from "@/api/generated/model"
import {
  getListProjectsQueryKey,
  useListProjects,
  useUpdateProject,
} from "@/api/generated/projects/projects"
import { Hint } from "@/components/Hint"
import { Page } from "@/components/Page"
import { SortableTableHead } from "@/components/SortableTableHead"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Label } from "@/components/ui/label"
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { CustomerLogo } from "@/features/customers/CustomerLogo"
import { formatDuration, formatEuro } from "@/lib/format"
import { groupByCustomer } from "@/lib/sidebarProjects"
import { useTableSort } from "@/lib/useTableSort"
import { BudgetBadge } from "./BudgetBadge"
import { BudgetForecast } from "./BudgetForecast"

import { ProjectDot } from "./color"
import { FromTemplateDialog } from "./FromTemplateDialog"
import { ProjectFormDialog } from "./ProjectFormDialog"

type DialogState = { open: false } | { open: true; project?: ProjectRead }
type FromTemplateState = { open: false } | { open: true; templateId?: string }

const PROJECT_SORT_KEYS = ["name", "rate", "budget", "billable"] as const
const TEMPLATE_SORT_KEYS = ["name", "estimate"] as const

function projectSortValue(
  project: ProjectRead,
  key: (typeof PROJECT_SORT_KEYS)[number],
): string | number | null {
  switch (key) {
    case "name":
      return project.name
    case "rate":
      return project.effective_hourly_rate_cents
    case "budget":
      // How much of it is used, so the ones running out come together.
      return project.budget_minutes
        ? project.budget_used_minutes / project.budget_minutes
        : null
    case "billable":
      return project.billable_default ? 0 : 1
  }
}

function templateSortValue(
  template: ProjectRead,
  key: (typeof TEMPLATE_SORT_KEYS)[number],
): string | number | null {
  return key === "name" ? template.name : template.estimate_minutes
}

const ALL_CUSTOMERS = "all"
const PROJECTS = "projects"
const TEMPLATES = "templates"

interface ProjectsPageProps {
  /** Only this customer's projects (from the URL); all when undefined. */
  customerId?: string
  onCustomerChange: (customerId: string | undefined) => void
  /** Shows the templates instead of the projects. */
  templates: boolean
  onTemplatesChange: (templates: boolean) => void
}

export function ProjectsPage({
  customerId,
  onCustomerChange,
  templates,
  onTemplatesChange,
}: ProjectsPageProps) {
  const { t } = useTranslation()
  const [showArchived, setShowArchived] = useState(false)
  const [dialog, setDialog] = useState<DialogState>({ open: false })
  const [fromTemplate, setFromTemplate] = useState<FromTemplateState>({
    open: false,
  })
  const customers = useListCustomers()
  // Keeps the current rows on screen while a filter change loads, instead of a skeleton;
  // but not when switching between projects and templates, whose rows don't fit the
  // other table.
  const projects = useListProjects(
    {
      customer_id: templates ? undefined : customerId,
      include_archived: showArchived,
      templates,
    },
    {
      query: {
        placeholderData: (previous) =>
          previous?.[0]?.is_template === templates ? previous : undefined,
      },
    },
  )

  // Projects sort within their customer; the customers stay in alphabetical order.
  const projectSort = useTableSort(
    "kapok.projects-sort",
    PROJECT_SORT_KEYS,
    projectSortValue,
  )
  const templateSort = useTableSort(
    "kapok.templates-sort",
    TEMPLATE_SORT_KEYS,
    templateSortValue,
  )

  const customerItems = [
    { value: ALL_CUSTOMERS, label: t("projects.allCustomers") },
    ...(customers.data ?? []).map((customer) => ({
      value: customer.id,
      label: customer.name,
    })),
  ]
  const hasCustomers = (customers.data?.length ?? 0) > 0

  return (
    <Page>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {t("projects.title")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {templates ? t("templates.subtitle") : t("projects.subtitle")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {!templates && (
            <Select
              items={customerItems}
              value={customerId ?? ALL_CUSTOMERS}
              onValueChange={(value) =>
                onCustomerChange(
                  value === ALL_CUSTOMERS || value === null ? undefined : value,
                )
              }
            >
              <SelectTrigger aria-label={t("projects.customerFilter")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {customerItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Label className="flex items-center gap-2 font-normal">
            <Switch checked={showArchived} onCheckedChange={setShowArchived} />
            {t("projects.showArchived")}
          </Label>
          {templates ? (
            <Button variant="cta" onClick={() => setDialog({ open: true })}>
              <PlusIcon data-icon="inline-start" />
              {t("templates.new")}
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={!hasCustomers}
                onClick={() => setFromTemplate({ open: true })}
              >
                <CopyPlusIcon data-icon="inline-start" />
                {t("templates.fromTemplate.action")}
              </Button>
              <Button
                variant="cta"
                disabled={!hasCustomers}
                onClick={() => setDialog({ open: true })}
              >
                <PlusIcon data-icon="inline-start" />
                {t("projects.new")}
              </Button>
            </>
          )}
        </div>
      </header>

      <ToggleGroup
        variant="outline"
        size="sm"
        className="self-start"
        aria-label={t("templates.switch")}
        value={[templates ? TEMPLATES : PROJECTS]}
        onValueChange={(value) => {
          if (value[0]) onTemplatesChange(value[0] === TEMPLATES)
        }}
      >
        <ToggleGroupItem value={PROJECTS}>
          <FolderKanbanIcon />
          {t("templates.projects")}
        </ToggleGroupItem>
        <ToggleGroupItem value={TEMPLATES}>
          <LayoutTemplateIcon />
          {t("templates.templates")}
        </ToggleGroupItem>
      </ToggleGroup>

      {projects.isPending || customers.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : projects.isError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("projects.loadError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => void projects.refetch()}>
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : templates ? (
        projects.data.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LayoutTemplateIcon />
              </EmptyMedia>
              <EmptyTitle>{t("templates.empty.title")}</EmptyTitle>
              <EmptyDescription>
                {t("templates.empty.description")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="border-y">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableTableHead column="name" {...templateSort.sorting}>
                    {t("projects.columns.name")}
                  </SortableTableHead>
                  <SortableTableHead
                    column="estimate"
                    {...templateSort.sorting}
                    className="text-right"
                  >
                    {t("tasks.fields.estimate")}
                  </SortableTableHead>
                  <TableHead className="w-12">
                    <span className="sr-only">
                      {t("projects.columns.actions")}
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {templateSort.sorted(projects.data).map((template) => (
                  <TemplateRow
                    key={template.id}
                    template={template}
                    onEdit={() => setDialog({ open: true, project: template })}
                    onUse={() =>
                      setFromTemplate({ open: true, templateId: template.id })
                    }
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )
      ) : !hasCustomers ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderKanbanIcon />
            </EmptyMedia>
            <EmptyTitle>{t("projects.noCustomers.title")}</EmptyTitle>
            <EmptyDescription>
              {t("projects.noCustomers.description")}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link to="/customers" className={buttonVariants()}>
              {t("projects.noCustomers.action")}
            </Link>
          </EmptyContent>
        </Empty>
      ) : projects.data.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderKanbanIcon />
            </EmptyMedia>
            <EmptyTitle>{t("projects.empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("projects.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="border-y">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableTableHead column="name" {...projectSort.sorting}>
                  {t("projects.columns.customerProject")}
                </SortableTableHead>
                {/* On a phone only the name and the menu: the rest would push the menu off the screen. */}
                <SortableTableHead
                  column="rate"
                  {...projectSort.sorting}
                  className="hidden md:table-cell text-right"
                >
                  {t("projects.columns.rate")}
                </SortableTableHead>
                <SortableTableHead
                  column="budget"
                  {...projectSort.sorting}
                  className="hidden md:table-cell text-right"
                >
                  {t("projects.columns.budget")}
                </SortableTableHead>
                <SortableTableHead
                  column="billable"
                  {...projectSort.sorting}
                  className="hidden md:table-cell"
                >
                  {t("projects.columns.billable")}
                </SortableTableHead>
                <TableHead className="w-12">
                  <span className="sr-only">
                    {t("projects.columns.actions")}
                  </span>
                </TableHead>
              </TableRow>
            </TableHeader>
            {/* Each customer, then its projects ("Kunde → Projekt 1, Projekt 2"). */}
            <TableBody>
              {groupByCustomer(projects.data).map(({ customer, projects }) => (
                <Fragment key={customer.id}>
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={5}
                      className="text-heading pt-4 font-semibold"
                    >
                      <span className="flex items-center gap-2">
                        <CustomerLogo customer={customer} />
                        {customer.name}
                      </span>
                    </TableCell>
                  </TableRow>
                  {projectSort.sorted(projects).map((project) => (
                    <ProjectRow
                      key={project.id}
                      project={project}
                      onEdit={() => setDialog({ open: true, project })}
                    />
                  ))}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <ProjectFormDialog
        open={dialog.open}
        project={dialog.open ? dialog.project : undefined}
        customerId={customerId}
        template={templates}
        onOpenChange={(open) => {
          if (!open) setDialog({ open: false })
        }}
      />
      <FromTemplateDialog
        open={fromTemplate.open}
        templateId={fromTemplate.open ? fromTemplate.templateId : undefined}
        customerId={customerId}
        onOpenChange={(open) => {
          if (!open) setFromTemplate({ open: false })
        }}
      />
    </Page>
  )
}

/** Archives or restores a project or template, with a toast. */
function useSetArchived(project: ProjectRead) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateProject()

  return async (value: boolean) => {
    try {
      const saved = await update.mutateAsync({
        projectId: project.id,
        data: { archived: value },
      })
      void queryClient.invalidateQueries({
        queryKey: getListProjectsQueryKey(),
      })
      toast.success(
        t(value ? "projects.toast.archived" : "projects.toast.restored", {
          name: saved.name,
        }),
      )
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
}

function ProjectName({
  project,
  className,
}: {
  project: ProjectRead
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <TableCell className={cn("font-medium", className)}>
      <Link
        to="/projects/$projectKey"
        params={{ projectKey: project.key }}
        className="inline-flex items-center gap-2 hover:underline"
      >
        <ProjectDot color={project.color} />
        {project.name}
      </Link>
      {project.archived_at !== null && (
        <Badge variant="outline" className="ml-2">
          {t("projects.status.archived")}
        </Badge>
      )}
    </TableCell>
  )
}

function ArchiveItem({ project }: { project: ProjectRead }) {
  const { t } = useTranslation()
  const setArchived = useSetArchived(project)
  return project.archived_at !== null ? (
    <DropdownMenuItem onClick={() => void setArchived(false)}>
      <ArchiveRestoreIcon />
      {t("projects.actions.restore")}
    </DropdownMenuItem>
  ) : (
    <DropdownMenuItem onClick={() => void setArchived(true)}>
      <ArchiveIcon />
      {t("projects.actions.archive")}
    </DropdownMenuItem>
  )
}

function RowMenu({
  project,
  children,
}: {
  project: ProjectRead
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <TableCell className="pr-4 text-right">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("projects.actions.menu", { name: project.name })}
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {children}
          <ArchiveItem project={project} />
        </DropdownMenuContent>
      </DropdownMenu>
    </TableCell>
  )
}

function TemplateRow({
  template,
  onEdit,
  onUse,
}: {
  template: ProjectRead
  onEdit: () => void
  onUse: () => void
}) {
  const { t } = useTranslation()
  return (
    <TableRow
      className={
        template.archived_at !== null ? "text-muted-foreground" : undefined
      }
    >
      <ProjectName project={template} />
      <TableCell className="text-right font-mono">
        {template.estimate_minutes === null ? (
          <span className="text-muted-foreground">–</span>
        ) : (
          formatDuration(template.estimate_minutes)
        )}
      </TableCell>
      <RowMenu project={template}>
        {/* An archived template has to be restored before it's used again. */}
        {template.archived_at === null && (
          <DropdownMenuItem onClick={onUse}>
            <CopyPlusIcon />
            {t("templates.use")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={onEdit}>
          <PencilIcon />
          {t("projects.actions.edit")}
        </DropdownMenuItem>
      </RowMenu>
    </TableRow>
  )
}

function ProjectRow({
  project,
  onEdit,
}: {
  project: ProjectRead
  onEdit: () => void
}) {
  const { t } = useTranslation()
  const archived = project.archived_at !== null

  return (
    <TableRow className={archived ? "text-muted-foreground" : undefined}>
      {/* Indented under its customer. */}
      <ProjectName project={project} className="pl-6" />
      <TableCell className="hidden md:table-cell text-right font-mono">
        {project.effective_hourly_rate_cents === null ? (
          <span className="text-muted-foreground font-sans">
            {t("projects.noRate")}
          </span>
        ) : (
          <Hint
            label={
              project.hourly_rate_cents === null
                ? t("projects.rateFromCustomer")
                : undefined
            }
          >
            <span
              className={
                project.hourly_rate_cents === null
                  ? "text-muted-foreground"
                  : undefined
              }
            >
              {t("projects.ratePerHour", {
                amount: formatEuro(project.effective_hourly_rate_cents),
              })}
            </span>
          </Hint>
        )}
      </TableCell>
      <TableCell className="hidden md:table-cell text-right font-mono">
        {project.budget_minutes === null ? (
          <span className="text-muted-foreground font-sans">
            {t("projects.noBudget")}
          </span>
        ) : (
          <span className="flex flex-col items-end gap-1">
            {project.budget_period === "monthly"
              ? t("projects.budget.cellMonth", {
                  used: formatDuration(project.budget_used_minutes),
                  budget: formatDuration(project.budget_minutes),
                })
              : t("projects.budget.cell", {
                  used: formatDuration(project.budget_used_minutes),
                  budget: formatDuration(project.budget_minutes),
                })}
            <BudgetForecast project={project} compact />
            <BudgetBadge
              used={project.budget_used_minutes}
              budget={project.budget_minutes}
            />
          </span>
        )}
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <Badge variant={project.billable_default ? "secondary" : "outline"}>
          {project.billable_default
            ? t("projects.billable.yes")
            : t("projects.billable.no")}
        </Badge>
      </TableCell>
      <RowMenu project={project}>
        <DropdownMenuItem onClick={onEdit}>
          <PencilIcon />
          {t("projects.actions.edit")}
        </DropdownMenuItem>
      </RowMenu>
    </TableRow>
  )
}
