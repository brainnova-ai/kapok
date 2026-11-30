import { keepPreviousData, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import {
  ChartColumnIcon,
  ChevronDownIcon,
  FileTextIcon,
  SheetIcon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import { useListCategories } from "@/api/generated/categories/categories"
import { useListCustomers } from "@/api/generated/customers/customers"
import type { GetTimeReportParams, TimeReport } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { useGetTimeReport } from "@/api/generated/reports/reports"
import { getListTimeEntriesQueryOptions } from "@/api/generated/time-entries/time-entries"
import { useListUsers } from "@/api/generated/users/users"
import { Kpi } from "@/components/Kpi"
import { Page } from "@/components/Page"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DelayedMascotLoader } from "@/features/mascot/MascotLoader"
import { DatePicker } from "@/features/tasks/DatePicker"
import {
  formatDate,
  formatDuration,
  formatEuro,
  formatPercent,
} from "@/lib/format"

import { timeEntriesCsv } from "./csv"
import { BILLABLE_FILTERS, type BillableFilter } from "./customerReport"
import { EstimateAccuracyCard } from "./EstimateAccuracyCard"
import { EstimateChart } from "./EstimateChart"
import { downloadCustomerReport, reportFileName } from "./exportCustomerReport"
import { margin, marginTone } from "./margin"
import { NonBillableCard } from "./NonBillableCard"
import { PausedCard } from "./PausedCard"
import { ProjectHoursChart } from "./ProjectHoursChart"
import { CustomerTable, PersonWeekTable, ProjectTable } from "./ReportTables"
import {
  type BillingMonth,
  billingMonth,
  DEFAULT_RANGE,
  RANGE_PRESETS,
  type RangePreset,
  type ReportSearch,
  reportRange,
  toReportParams,
} from "./reportFilters"
import { TaskTimeTable } from "./TaskTimeTable"

const ALL = "all"

/** Billable hours and value for a date range, by project, customer and person. */
export function ReportsPage({
  search,
  onSearchChange,
}: {
  search: ReportSearch
  onSearchChange: (search: ReportSearch) => void
}) {
  const { t } = useTranslation()
  const params = toReportParams(search)
  // Keeps the current numbers on screen while a filter change loads, instead of a skeleton.
  const report = useGetTimeReport(params, {
    query: { placeholderData: keepPreviousData },
  })
  const range = reportRange(search)

  return (
    <Page>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {t("reports.title")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t("reports.subtitle", {
              from: formatDate(range.from),
              to: formatDate(range.to),
            })}
          </p>
        </div>
        <ExportMenu search={search} />
      </header>

      <Filters search={search} onChange={onSearchChange} />

      {report.isPending ? (
        <DelayedMascotLoader label={t("mascot.loading.reports")}>
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {[1, 2, 3, 4].map((tile) => (
                <Skeleton key={tile} className="h-24" />
              ))}
            </div>
            <Skeleton className="h-64" />
          </div>
        </DelayedMascotLoader>
      ) : report.isError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("reports.loadError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => void report.refetch()}>
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ReportBody
          report={report.data}
          params={params}
          billing={billingMonth(search)}
        />
      )}

      <PausedCard
        params={{
          customer_id: params.customer_id,
          project_id: params.project_id,
        }}
      />
    </Page>
  )
}

/** Logged vs. estimated hours for every project with an estimate; hidden if none. */
function EstimateCard({ report }: { report: TimeReport }) {
  const { t } = useTranslation()
  if (report.estimates.length === 0) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("reports.estimateChart.title")}</CardTitle>
        <CardDescription>
          {t("reports.estimateChart.description")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <EstimateChart estimates={report.estimates} />
      </CardContent>
    </Card>
  )
}

function ReportBody({
  report,
  params,
  billing,
}: {
  report: TimeReport
  /** The report's filters, for the cards that load their own data. */
  params: GetTimeReportParams
  /** The month shown, when the range is exactly one. */
  billing: BillingMonth | null
}) {
  const { t } = useTranslation()
  const { totals } = report
  const result = margin(totals)

  if (totals.total_minutes === 0) {
    return (
      <>
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ChartColumnIcon />
            </EmptyMedia>
            <EmptyTitle>{t("reports.empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("reports.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
        {/* Estimates don't depend on the range, so they show without hours too. */}
        <EstimateCard report={report} />
        <NonBillableCard estimates={report.estimates} />
        <EstimateAccuracyCard params={params} />
      </>
    )
  }

  return (
    <>
      <div
        className={cn(
          "grid grid-cols-2 gap-4",
          result ? "md:grid-cols-5" : "md:grid-cols-4",
        )}
      >
        <Kpi
          highlight
          label={t("reports.kpi.value")}
          value={formatEuro(totals.billable_value_cents)}
          note={
            totals.unrated_billable_minutes > 0
              ? t("reports.unrated", {
                  duration: formatDuration(totals.unrated_billable_minutes),
                })
              : undefined
          }
        />
        <Kpi
          label={t("reports.kpi.total")}
          value={formatDuration(totals.total_minutes)}
        />
        <Kpi
          label={t("reports.kpi.billable")}
          value={formatDuration(totals.billable_minutes)}
        />
        <Kpi
          label={t("reports.kpi.billableShare")}
          value={formatPercent(totals.billable_minutes / totals.total_minutes)}
        />
        {/* Admins only: the report has cost figures then. */}
        {result && (
          <Kpi
            label={t("costs.margin")}
            value={formatEuro(result.cents)}
            valueClassName={marginTone(result)}
            note={[
              result.ratio === null ? null : formatPercent(result.ratio),
              totals.uncosted_minutes
                ? t("costs.uncosted", {
                    duration: formatDuration(totals.uncosted_minutes),
                  })
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("reports.byProject")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ProjectHoursChart projects={report.by_project} />
        </CardContent>
      </Card>

      <EstimateCard report={report} />
      <NonBillableCard estimates={report.estimates} />
      <EstimateAccuracyCard params={params} />

      <Tabs defaultValue="projects">
        <TabsList>
          <TabsTrigger value="projects">
            {t("reports.tabs.projects")}
          </TabsTrigger>
          <TabsTrigger value="customers">
            {t("reports.tabs.customers")}
          </TabsTrigger>
          <TabsTrigger value="people">{t("reports.tabs.people")}</TabsTrigger>
          <TabsTrigger value="tasks">{t("reports.tabs.tasks")}</TabsTrigger>
        </TabsList>
        <div className="mt-2 border-y">
          <TabsContent value="projects">
            <ProjectTable report={report} />
          </TabsContent>
          <TabsContent value="customers">
            <CustomerTable report={report} billing={billing} />
          </TabsContent>
          <TabsContent value="people">
            <PersonWeekTable report={report} />
          </TabsContent>
          <TabsContent value="tasks">
            <TaskTimeTable params={params} />
          </TabsContent>
        </div>
      </Tabs>
    </>
  )
}

function Filters({
  search,
  onChange,
}: {
  search: ReportSearch
  onChange: (search: ReportSearch) => void
}) {
  const { t } = useTranslation()
  const customers = useListCustomers({ include_archived: true })
  const projects = useListProjects({
    include_archived: true,
    // Left out when empty: a null would be sent as the string "null".
    ...(search.customer && { customer_id: search.customer }),
  })
  const users = useListUsers()
  const categories = useListCategories()
  const preset = search.range ?? DEFAULT_RANGE
  const range = reportRange(search)

  const rangeLabels: Record<RangePreset, string> = {
    this_week: t("reports.range.this_week"),
    last_week: t("reports.range.last_week"),
    this_month: t("reports.range.this_month"),
    last_month: t("reports.range.last_month"),
    this_year: t("reports.range.this_year"),
    custom: t("reports.range.custom"),
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <FilterSelect
        label={t("reports.filters.range")}
        items={RANGE_PRESETS.map((value) => ({
          value,
          label: rangeLabels[value],
        }))}
        value={preset}
        onChange={(value) => {
          const next = value as RangePreset
          onChange({
            ...search,
            range: next === DEFAULT_RANGE ? undefined : next,
            // A custom range starts from the range shown so far.
            from: next === "custom" ? range.from : undefined,
            to: next === "custom" ? range.to : undefined,
          })
        }}
      />
      {preset === "custom" && (
        <>
          <DatePicker
            label={t("reports.filters.from")}
            value={range.from}
            onChange={(from) =>
              onChange({ ...search, from: from ?? undefined })
            }
          />
          <span className="text-muted-foreground">–</span>
          <DatePicker
            label={t("reports.filters.to")}
            value={range.to}
            onChange={(to) => onChange({ ...search, to: to ?? undefined })}
          />
        </>
      )}
      <FilterSelect
        label={t("reports.filters.customer")}
        items={[
          { value: ALL, label: t("reports.filters.allCustomers") },
          ...(customers.data ?? []).map((customer) => ({
            value: customer.id,
            label: customer.name,
          })),
        ]}
        value={search.customer ?? ALL}
        onChange={(value) =>
          // A project of another customer would filter everything out.
          onChange({
            ...search,
            customer: value === ALL ? undefined : value,
            project: undefined,
          })
        }
      />
      <FilterSelect
        label={t("reports.filters.project")}
        items={[
          { value: ALL, label: t("reports.filters.allProjects") },
          ...(projects.data ?? []).map((project) => ({
            value: project.id,
            label: project.name,
          })),
        ]}
        value={search.project ?? ALL}
        onChange={(value) =>
          onChange({ ...search, project: value === ALL ? undefined : value })
        }
      />
      <FilterSelect
        label={t("reports.filters.person")}
        items={[
          { value: ALL, label: t("reports.filters.allPeople") },
          ...(users.data ?? []).map((user) => ({
            value: user.id,
            label: user.name,
          })),
        ]}
        value={search.user ?? ALL}
        onChange={(value) =>
          onChange({ ...search, user: value === ALL ? undefined : value })
        }
      />
      {(categories.data?.length ?? 0) > 0 && (
        <FilterSelect
          label={t("reports.filters.category")}
          items={[
            { value: ALL, label: t("reports.filters.allCategories") },
            ...(categories.data ?? []).map((category) => ({
              value: category.id,
              label: category.name,
            })),
          ]}
          value={search.category ?? ALL}
          onChange={(value) =>
            onChange({
              ...search,
              category: value === ALL ? undefined : value,
            })
          }
        />
      )}
    </div>
  )
}

function FilterSelect({
  label,
  items,
  value,
  onChange,
}: {
  label: string
  items: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChange(next)
      }}
    >
      <SelectTrigger size="sm" className="w-44" aria-label={label}>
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

/** Exports the filtered entries: as CSV for invoicing, or as the hours report (PDF) to
 *  send to the customer. The report needs a customer filter; the others apply too. */
function ExportMenu({ search }: { search: ReportSearch }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const customers = useListCustomers({ include_archived: true })
  const [busy, setBusy] = useState(false)
  const customer = customers.data?.find((c) => c.id === search.customer)

  const included: Record<BillableFilter, string> = {
    all: t("reports.exportMenu.all"),
    billable: t("reports.exportMenu.billable"),
    non_billable: t("reports.exportMenu.nonBillable"),
  }

  /** Loads the filtered entries (finished ones only), then hands them on. */
  async function exporting(
    save: (
      entries: Awaited<ReturnType<typeof loadEntries>>,
      params: ReturnType<typeof toReportParams>,
    ) => Promise<void> | void,
  ) {
    setBusy(true)
    try {
      const params = toReportParams(search)
      await save(await loadEntries(params), params)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  function loadEntries(params: ReturnType<typeof toReportParams>) {
    return queryClient.fetchQuery(
      getListTimeEntriesQueryOptions({ ...params, include_running: false }),
    )
  }

  function exportCsv() {
    return exporting((entries, params) => {
      const csv = timeEntriesCsv(entries, {
        headers: {
          date: t("reports.csv.date"),
          person: t("reports.csv.person"),
          customer: t("reports.csv.customer"),
          project: t("reports.csv.project"),
          task: t("reports.csv.task"),
          title: t("reports.csv.title"),
          note: t("reports.csv.note"),
          hours: t("reports.csv.hours"),
          billable: t("reports.csv.billable"),
          rate: t("reports.csv.rate"),
          amount: t("reports.csv.amount"),
        },
        yes: t("reports.csv.yes"),
        no: t("reports.csv.no"),
      })
      const url = URL.createObjectURL(
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
      )
      const link = document.createElement("a")
      link.href = url
      link.download = `${t("reports.csv.fileName")}_${params.date_from}_${params.date_to}.csv`
      link.click()
      URL.revokeObjectURL(url)
    })
  }

  function exportReport(filter: BillableFilter) {
    if (!customer) return
    const range = reportRange(search)
    const period = t("reports.hoursReport.period", {
      from: formatDate(range.from),
      to: formatDate(range.to),
    })
    return exporting((entries) =>
      downloadCustomerReport({
        entries,
        filter,
        customerName: customer.name,
        fileName: reportFileName(
          t("reports.hoursReport.title"),
          customer.name,
          range,
        ),
        labels: {
          title: t("reports.hoursReport.title"),
          period,
          included: included[filter],
          createdAt: t("reports.hoursReport.createdAt", {
            date: formatDate(new Date()),
          }),
          date: t("reports.hoursReport.date"),
          person: t("reports.hoursReport.person"),
          note: t("reports.hoursReport.note"),
          hours: t("reports.hoursReport.hours"),
          amount: t("reports.hoursReport.amount"),
          taskTotal: t("reports.hoursReport.taskTotal"),
          projectTotal: (name) =>
            t("reports.hoursReport.projectTotal", { name }),
          totalHours: t("reports.hoursReport.totalHours"),
          billableHours: t("reports.hoursReport.billableHours"),
          netAmount: t("reports.hoursReport.netAmount"),
          notBillable: t("reports.hoursReport.notBillable"),
          noRate: t("reports.hoursReport.noRate"),
          unrated: (hours) => t("reports.hoursReport.unrated", { hours }),
          noTime: t("reports.hoursReport.noTime"),
          page: (page, total) => t("reports.hoursReport.page", { page, total }),
        },
      }),
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="cta" disabled={busy} />}>
        {t("reports.exportMenu.button")}
        <ChevronDownIcon data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onClick={() => void exportCsv()}>
          <SheetIcon />
          {t("reports.exportMenu.csv")}
        </DropdownMenuItem>
        {customer ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FileTextIcon />
              {t("reports.exportMenu.hoursReport")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {BILLABLE_FILTERS.map((filter) => (
                <DropdownMenuItem
                  key={filter}
                  onClick={() => void exportReport(filter)}
                >
                  {included[filter]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : (
          // The disabled item ignores the pointer, so the wrapper gets the hover.
          <Tooltip>
            <TooltipTrigger render={<div />}>
              <DropdownMenuItem disabled>
                <FileTextIcon />
                {t("reports.exportMenu.hoursReport")}
              </DropdownMenuItem>
            </TooltipTrigger>
            <TooltipContent side="left">
              {t("reports.exportMenu.pickCustomer")}
            </TooltipContent>
          </Tooltip>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
