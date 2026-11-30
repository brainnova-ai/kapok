import { keepPreviousData } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

import { useGetTeamCapacity } from "@/api/generated/capacity/capacity"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { UserAvatar } from "@/features/tasks/Assignees"
import { isWeekend } from "@/features/team/calendar"
import { WEEKDAY_SHORT } from "@/features/team/labels"
import { today } from "@/lib/dates"
import { formatBalance, formatDayMonth, formatDuration } from "@/lib/format"
import { cn } from "@/lib/utils"

import { DayOffNote } from "./DayOffNote"
import { capacityByDate, dayOff, isFreeDay } from "./timesheet"

/** Everyone's week: hours logged per day against the week's target, days off greyed out,
 *  and each person's difference and overtime. Gaps stay neutral: no colors for missing
 *  hours. A name opens that person's timesheet for the week. */
export function TeamTimesheet({ days }: { days: string[] }) {
  const { t } = useTranslation()
  // The previous week stays on screen (dimmed) while the next loads.
  const team = useGetTeamCapacity(
    { date_from: days[0] ?? "", date_to: days.at(-1) ?? "" },
    { query: { placeholderData: keepPreviousData } },
  )

  if (team.isPending) return <Skeleton className="h-48 w-full" />
  if (team.isError)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>{t("time.loadError")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={() => void team.refetch()}>
            {t("actions.retry")}
          </Button>
        </EmptyContent>
      </Empty>
    )

  // By date: a week still on screen while the next loads fills no day of it.
  const members = team.data.map((member) => ({
    ...member,
    byDate: capacityByDate(member.days),
  }))
  // Holidays are the same for everyone.
  const holidays = new Set(
    members.flatMap((member) =>
      member.days.filter((day) => day.holiday !== null).map((day) => day.date),
    ),
  )
  // The footer compares hours with targets, so it counts only people with weekly hours.
  const scheduled = members.filter((member) => member.has_schedule)
  const dayTotals = days.map((day) =>
    scheduled.reduce(
      (sum, member) => sum + (member.byDate.get(day)?.logged_minutes ?? 0),
      0,
    ),
  )

  return (
    <div
      aria-busy={team.isPlaceholderData}
      className={cn(
        "overflow-x-auto border-y transition-opacity",
        team.isPlaceholderData && "opacity-60",
      )}
    >
      <Table className="min-w-[68rem] table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-48 pl-2">{t("timesheet.person")}</TableHead>
            {days.map((day, index) => (
              <TableHead
                key={day}
                className={cn(
                  "text-right",
                  day === today() && "text-cta",
                  (isWeekend(day) || holidays.has(day)) && "bg-muted",
                )}
              >
                {WEEKDAY_SHORT[index]} {formatDayMonth(day)}
              </TableHead>
            ))}
            <TableHead className="w-22 text-right">
              {t("capacity.weekLogged")}
            </TableHead>
            <TableHead className="w-22 text-right">
              {t("capacity.weekTarget")}
            </TableHead>
            <TableHead className="w-24 text-right">
              {t("capacity.weekDifference")}
            </TableHead>
            <TableHead className="w-36 pr-2 text-right">
              {t("capacity.overtime")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((member) => (
            <TableRow key={member.user.id} className="hover:bg-transparent">
              <TableCell className="truncate pl-2">
                <Link
                  to="/timesheet"
                  search={{ user: member.user.id, week: days[0] }}
                  className="flex items-center gap-2 text-[0.8125rem] text-heading hover:underline"
                >
                  <UserAvatar user={member.user} className="size-5" />
                  <span className="truncate">{member.user.name}</span>
                </Link>
              </TableCell>
              {days.map((day) => {
                const capacityDay = member.byDate.get(day)
                const logged = capacityDay?.logged_minutes ?? 0
                const off = dayOff(capacityDay)
                const free = isFreeDay(day, capacityDay, member.has_schedule)
                return (
                  <TableCell
                    key={day}
                    className={cn("py-0.5 text-right", free && "bg-muted")}
                  >
                    <div className="flex flex-col items-end">
                      {/* A day off without hours shows just what it is. */}
                      {(logged > 0 || !off) && (
                        <span
                          className={cn(
                            "font-mono text-[0.8125rem]",
                            logged > 0
                              ? "text-heading"
                              : "text-muted-foreground",
                          )}
                        >
                          {logged > 0 ? formatDuration(logged) : "–"}
                        </span>
                      )}
                      <DayOffNote day={capacityDay} />
                    </div>
                  </TableCell>
                )
              })}
              <TableCell className="text-right font-mono text-[0.8125rem] text-heading">
                {formatDuration(member.logged_minutes)}
              </TableCell>
              {member.has_schedule ? (
                <>
                  <TableCell className="text-right font-mono text-[0.8125rem]">
                    {formatDuration(member.capacity_minutes)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-[0.8125rem]">
                    {formatBalance(member.balance_minutes)}
                  </TableCell>
                  <TableCell className="pr-2 text-right font-mono text-[0.8125rem]">
                    {formatBalance(member.balance_after)}
                  </TableCell>
                </>
              ) : (
                <TableCell
                  colSpan={3}
                  className="pr-2 text-right text-[0.75rem] text-muted-foreground"
                >
                  {t("timesheet.noSchedule")}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow className="hover:bg-transparent">
            <TableCell className="truncate pl-2 font-bold">
              {scheduled.length < members.length
                ? t("timesheet.totalScheduled")
                : t("timesheet.total")}
            </TableCell>
            {dayTotals.map((minutes, index) => (
              <TableCell
                key={days[index]}
                className="text-right font-mono text-[0.8125rem]"
              >
                {minutes > 0 ? formatDuration(minutes) : "–"}
              </TableCell>
            ))}
            <TableCell className="text-right font-mono text-[0.8125rem]">
              {formatDuration(dayTotals.reduce((sum, m) => sum + m, 0))}
            </TableCell>
            <TableCell className="text-right font-mono text-[0.8125rem]">
              {formatDuration(
                scheduled.reduce(
                  (sum, member) => sum + member.capacity_minutes,
                  0,
                ),
              )}
            </TableCell>
            <TableCell colSpan={2} />
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  )
}
