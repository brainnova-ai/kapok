import { Link } from "@tanstack/react-router"
import { differenceInCalendarDays } from "date-fns"
import { ChevronRightIcon } from "lucide-react"
import { Fragment } from "react"
import { useTranslation } from "react-i18next"

import type { GetPausedReportParams } from "@/api/generated/model"
import { useGetPausedReport } from "@/api/generated/reports/reports"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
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
import { formatDate } from "@/lib/format"

/** What's paused per customer, and since when. Independent of the date range (it's about
 *  now); only the customer and project filters apply. Folded until clicked; hidden if
 *  nothing is paused. */
export function PausedCard({ params }: { params: GetPausedReportParams }) {
  const { t } = useTranslation()
  const report = useGetPausedReport(params)
  if (!report.isSuccess || report.data.length === 0) return null
  const total = report.data.reduce((sum, group) => sum + group.tasks.length, 0)

  return (
    <Card>
      <Collapsible>
        <CardHeader>
          <CollapsibleTrigger className="group/trigger -mx-1 flex items-center gap-2 rounded-md px-1 text-left font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <ChevronRightIcon
              aria-hidden
              className="text-muted-foreground size-4 transition-transform group-data-[panel-open]/trigger:rotate-90"
            />
            {t("reports.paused.title")}
            <Badge variant="secondary" className="font-mono">
              {total}
            </Badge>
          </CollapsibleTrigger>
          <CardDescription>{t("reports.paused.description")}</CardDescription>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="mt-4 border-y px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">
                    {t("reports.paused.task")}
                  </TableHead>
                  <TableHead>{t("reports.project")}</TableHead>
                  <TableHead className="w-36">
                    {t("reports.paused.since")}
                  </TableHead>
                  <TableHead className="w-24 pr-4">
                    {t("tasks.fields.assignees")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.data.map((group) => (
                  <Fragment key={group.customer.id}>
                    <TableRow className="bg-muted/50 hover:bg-muted/50">
                      <TableCell colSpan={4} className="pl-4 font-semibold">
                        {group.customer.name}
                        <span className="text-muted-foreground ml-2 font-mono text-xs font-normal">
                          {group.tasks.length}
                        </span>
                      </TableCell>
                    </TableRow>
                    {group.tasks.map((row) => {
                      const days = differenceInCalendarDays(
                        new Date(),
                        new Date(row.paused_since),
                      )
                      return (
                        <TableRow key={row.task.id}>
                          <TableCell className="pl-4">
                            <Link
                              to="/tasks/$taskKey"
                              params={{ taskKey: row.task.key }}
                              className="hover:underline"
                            >
                              <span className="text-muted-foreground mr-2 font-mono text-xs">
                                {row.task.key}
                              </span>
                              {row.task.title}
                            </Link>
                          </TableCell>
                          <TableCell>
                            <span className="inline-flex items-center gap-2">
                              <ProjectDot color={row.project.color} />
                              {row.project.name}
                            </span>
                          </TableCell>
                          <TableCell>
                            <span className="flex flex-col">
                              {formatDate(row.paused_since)}
                              <span className="text-muted-foreground font-mono text-xs">
                                {t("reports.paused.days", { count: days })}
                              </span>
                            </span>
                          </TableCell>
                          <TableCell className="pr-4">
                            <span className="flex -space-x-1.5">
                              {row.assignees.map((user) => (
                                <UserAvatar
                                  key={user.id}
                                  user={user}
                                  className="size-5"
                                />
                              ))}
                            </span>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
