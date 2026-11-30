import { keepPreviousData } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import type {
  EstimateAccuracy,
  EstimateAccuracyReport,
  GetEstimateAccuracyReportParams,
} from "@/api/generated/model"
import { useGetEstimateAccuracyReport } from "@/api/generated/reports/reports"
import { TruncatedText } from "@/components/TruncatedText"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ProjectDot } from "@/features/projects/color"
import { UserAvatar } from "@/features/tasks/Assignees"
import { formatFactor } from "@/lib/format"

/** How long the tasks done in the range took against their estimates: the median of
 *  logged time ÷ estimate, overall, per person and per project. All of the report's
 *  filters apply. Hidden until loaded. */
export function EstimateAccuracyCard({
  params,
}: {
  params: GetEstimateAccuracyReportParams
}) {
  const { t } = useTranslation()
  // Keeps the current numbers on screen while a filter change loads.
  const report = useGetEstimateAccuracyReport(params, {
    query: { placeholderData: keepPreviousData },
  })
  if (!report.isSuccess) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("reports.accuracy.title")}</CardTitle>
        <CardDescription>{t("reports.accuracy.description")}</CardDescription>
      </CardHeader>
      <AccuracyContent report={report.data} />
    </Card>
  )
}

function AccuracyContent({ report }: { report: EstimateAccuracyReport }) {
  const { t } = useTranslation()
  const { overall } = report

  if (overall === null) {
    return (
      <CardContent>
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("reports.accuracy.empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("reports.accuracy.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CardContent>
    )
  }

  return (
    <>
      <CardContent className="flex flex-col gap-0.5">
        <p className="text-base font-semibold">
          {t("reports.accuracy.summary", {
            factor: formatFactor(overall.median_ratio),
            count: overall.task_count,
          })}
        </p>
        {overall.unlogged_count > 0 && (
          <p className="text-muted-foreground text-xs">
            {t("reports.accuracy.unlogged", { count: overall.unlogged_count })}
          </p>
        )}
      </CardContent>
      <CardContent className="grid items-start gap-4 md:grid-cols-2">
        <AccuracyTable
          label={t("reports.person")}
          rows={report.by_user.map((row) => ({
            key: row.user.id,
            name: (
              <span className="flex items-center gap-2">
                <UserAvatar user={row.user} className="size-5" />
                {row.user.name}
              </span>
            ),
            accuracy: row,
          }))}
          empty={t("reports.accuracy.noAssignees")}
        />
        <AccuracyTable
          label={t("reports.project")}
          rows={report.by_project.map((row) => ({
            key: row.project.id,
            name: (
              <Link
                to="/projects/$projectKey"
                params={{ projectKey: row.project.key }}
                className="flex max-w-64 min-w-0 items-center gap-2 hover:underline"
              >
                <ProjectDot color={row.project.color} />
                <TruncatedText text={row.project.name} />
              </Link>
            ),
            accuracy: row,
          }))}
        />
      </CardContent>
    </>
  )
}

/** One row per person or project: the median factor and the number of tasks. */
function AccuracyTable({
  label,
  rows,
  empty,
}: {
  label: string
  rows: { key: string; name: ReactNode; accuracy: EstimateAccuracy }[]
  /** Shown instead of rows when there are none. */
  empty?: string
}) {
  const { t } = useTranslation()
  return (
    <div className="border-y">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{label}</TableHead>
            <TableHead className="w-24 text-right">
              {t("reports.accuracy.median")}
            </TableHead>
            <TableHead className="w-28 text-right">
              {t("reports.accuracy.tasks")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && empty && (
            <TableRow>
              <TableCell colSpan={3} className="text-muted-foreground">
                {empty}
              </TableCell>
            </TableRow>
          )}
          {rows.map(({ key, name, accuracy }) => (
            <TableRow key={key}>
              <TableCell>{name}</TableCell>
              <TableCell className="text-right font-mono">
                {formatFactor(accuracy.median_ratio)}
              </TableCell>
              <TableCell className="text-right font-mono">
                {accuracy.task_count}
                {accuracy.unlogged_count > 0 && (
                  <span className="text-muted-foreground block text-xs">
                    {t("reports.accuracy.unloggedShort", {
                      count: accuracy.unlogged_count,
                    })}
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
