import { keepPreviousData, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import { ChartColumnIcon, DownloadIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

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
import { DelayedMascotLoader } from "@/features/mascot/MascotLoader"
import { DatePicker } from "@/features/tasks/DatePicker"
import {
  formatDate,
  formatDuration,
  formatEuro,
  formatPercent,
} from "@/lib/format"

import { EstimateAccuracyCard } from "./EstimateAccuracyCard"
import { EstimateChart } from "./EstimateChart"
import { ExportDialog } from "./ExportDialog"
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
        <ExportButton search={search} />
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

/** Opens the export of the filtered entries: CSV or the hours report (PDF), for the
 *  team or the customer. The PDF needs a customer filter; the others apply too. */
function ExportButton({ search }: { search: ReportSearch }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const customers = useListCustomers({ include_archived: true })
  const [open, setOpen] = useState(false)
  const customer = customers.data?.find((c) => c.id === search.customer)
  const range = reportRange(search)

  return (
    <>
      <Button variant="cta" onClick={() => setOpen(true)}>
        <DownloadIcon data-icon="inline-start" />
        {t("reports.exportMenu.button")}
      </Button>
      <ExportDialog
        open={open}
        onOpenChange={setOpen}
        description={t("reports.exportDialog.reportDescription", {
          from: formatDate(range.from),
          to: formatDate(range.to),
        })}
        source={{
          customerName: customer?.name ?? null,
          range,
          load: () =>
            queryClient.fetchQuery(
              getListTimeEntriesQueryOptions({
                ...toReportParams(search),
                include_running: false,
              }),
            ),
        }}
      />
    </>
  )
}
