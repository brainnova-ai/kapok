import { Fragment } from "react"
import { useTranslation } from "react-i18next"
import type { ProjectEstimate } from "@/api/generated/model"
import { TruncatedText } from "@/components/TruncatedText"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ProjectDot } from "@/features/projects/color"
import { formatDuration, formatPercent } from "@/lib/format"

import { nonBillableGroups } from "./nonBillable"

/** How much estimated work sits on non-billable tasks, per customer and project: what
 *  we plan to do without billing it. Like the estimate chart, regardless of the range. */
export function NonBillableCard({
  estimates,
}: {
  estimates: ProjectEstimate[]
}) {
  const { t } = useTranslation()
  const { groups, estimate, nonBillable } = nonBillableGroups(estimates)
  if (groups.length === 0) return null

  const numbers = (total: number, part: number) => (
    <>
      <TableCell className="text-right font-mono">
        {formatDuration(total)}
      </TableCell>
      <TableCell className="text-right font-mono">
        {formatDuration(part)}
      </TableCell>
      <TableCell className="text-right font-mono">
        {formatPercent(part / total)}
      </TableCell>
    </>
  )

  return (
    <Card data-feedback="non-billable-estimates">
      <CardHeader>
        <CardTitle>{t("reports.nonBillableEstimates.title")}</CardTitle>
        <CardDescription>
          {t("reports.nonBillableEstimates.description")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("projects.columns.customerProject")}</TableHead>
              <TableHead className="w-28 text-right">
                {t("reports.nonBillableEstimates.estimate")}
              </TableHead>
              <TableHead className="w-36 text-right">
                {t("reports.nonBillableEstimates.nonBillable")}
              </TableHead>
              <TableHead className="w-20 text-right">
                {t("reports.nonBillableEstimates.share")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map((group) => (
              <Fragment key={group.customer.id}>
                <TableRow className="hover:bg-transparent">
                  <TableCell className="text-heading font-semibold">
                    {group.customer.name}
                  </TableCell>
                  {numbers(group.estimate, group.nonBillable)}
                </TableRow>
                {group.projects.map((row) => (
                  <TableRow key={row.project.id}>
                    <TableCell className="pl-6">
                      <span className="flex max-w-64 min-w-0 items-center gap-2">
                        <ProjectDot color={row.project.color} />
                        <TruncatedText text={row.project.name} />
                      </span>
                    </TableCell>
                    {numbers(
                      row.estimate_minutes,
                      row.non_billable_estimate_minutes,
                    )}
                  </TableRow>
                ))}
              </Fragment>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>{t("reports.nonBillableEstimates.total")}</TableCell>
              {numbers(estimate, nonBillable)}
            </TableRow>
          </TableFooter>
        </Table>
      </CardContent>
    </Card>
  )
}
