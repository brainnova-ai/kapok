import { keepPreviousData } from "@tanstack/react-query"
import { PlusIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { useGetTeamCapacity } from "@/api/generated/capacity/capacity"
import type {
  AbsenceRead,
  TeamMemberCapacity,
  UserRead,
} from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useMascot } from "@/features/mascot/preference"
import { UserAvatar } from "@/features/tasks/Assignees"
import { today } from "@/lib/dates"
import {
  formatClockRange,
  formatDate,
  formatDayMonth,
  formatDuration,
} from "@/lib/format"
import { cn } from "@/lib/utils"
import { CellButton } from "./CellButton"
import { absencesOn, isWeekend, partOn } from "./calendar"
import {
  kindStyles,
  useAbsenceKindLabels,
  useAbsenceLabel,
  WEEKDAY_SHORT,
} from "./labels"
import { VacationFace, VacationTooltip } from "./VacationCard"
import { runPosition } from "./vacation"

/** A week in detail, like the timesheet: per person and day the absences with their
 *  times, holidays and the target hours that are left. */
export function TeamWeek({
  days,
  users,
  absences,
  holidayNames,
  canEdit,
  onOpen,
}: {
  /** Monday to Sunday (API days). */
  days: string[]
  users: UserRead[]
  absences: AbsenceRead[]
  holidayNames: Map<string, string>
  canEdit: (userId: string) => boolean
  /** Opens an absence, or a new one for `userId` on `day` when undefined. */
  onOpen: (
    absence: AbsenceRead | undefined,
    day: string,
    userId: string,
  ) => void
}) {
  const { t } = useTranslation()
  // Everyone's week in one request; the previous week stays while the next loads.
  const team = useGetTeamCapacity(
    { date_from: days[0] ?? "", date_to: days.at(-1) ?? "" },
    { query: { placeholderData: keepPreviousData } },
  )
  const capacityOf = new Map(
    (team.data ?? []).map((member) => [member.user.id, member]),
  )
  return (
    <div className="overflow-x-auto border-y">
      <Table className="min-w-[56rem] table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-40 pl-4">{t("team.person")}</TableHead>
            {days.map((day, index) => (
              <TableHead
                key={day}
                className={cn("text-xs", day === today() && "text-cta")}
              >
                {WEEKDAY_SHORT[index]} {formatDayMonth(day)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map((user) => (
            <WeekRow
              key={user.id}
              user={user}
              days={days}
              absences={absences}
              holidayNames={holidayNames}
              capacity={capacityOf.get(user.id)}
              editable={canEdit(user.id)}
              onOpen={(absence, day) => onOpen(absence, day, user.id)}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function WeekRow({
  user,
  days,
  absences,
  holidayNames,
  capacity,
  editable,
  onOpen,
}: {
  user: UserRead
  days: string[]
  absences: AbsenceRead[]
  holidayNames: Map<string, string>
  /** This person's days from the team request (no Soll without weekly hours). */
  capacity?: TeamMemberCapacity
  editable: boolean
  onOpen: (absence: AbsenceRead | undefined, day: string) => void
}) {
  const { t } = useTranslation()
  const capacityOn = new Map(
    capacity?.has_schedule ? capacity.days.map((day) => [day.date, day]) : [],
  )

  return (
    <TableRow className="hover:bg-transparent">
      <TableCell className="truncate pl-4 align-top">
        <span className="flex items-center gap-2">
          <UserAvatar user={user} className="size-5" />
          <span className="truncate">{user.name}</span>
        </span>
      </TableCell>
      {days.map((day) => {
        const holiday = holidayNames.get(day)
        const target = capacityOn.get(day)
        return (
          <TableCell
            key={day}
            className={cn(
              "group h-20 p-1.5 align-top whitespace-normal",
              (isWeekend(day) || holiday !== undefined) && "bg-muted",
            )}
          >
            <div className="flex h-full flex-col gap-1 text-xs">
              {holiday && (
                <Hint label={holiday} whenCut>
                  <span className="text-muted-foreground truncate">
                    {holiday}
                  </span>
                </Hint>
              )}
              {absencesOn(absences, user.id, day).map((absence) => (
                <AbsenceChip
                  key={absence.id}
                  absence={absence}
                  day={day}
                  firstShown={days[0] ?? day}
                  editable={editable}
                  onOpen={() => onOpen(absence, day)}
                />
              ))}
              <div className="mt-auto flex items-center justify-between gap-1">
                {target && target.scheduled_minutes > 0 ? (
                  <span className="text-muted-foreground font-mono">
                    {t("team.week.target", {
                      hours: formatDuration(target.capacity_minutes),
                    })}
                  </span>
                ) : (
                  <span />
                )}
                {editable && (
                  <Hint label={t("team.week.add", { date: formatDate(day) })}>
                    <Button
                      variant="outline"
                      size="icon-xs"
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                      aria-label={t("team.week.add", { date: formatDate(day) })}
                      onClick={() => onOpen(undefined, day)}
                    >
                      <PlusIcon />
                    </Button>
                  </Hint>
                )}
              </div>
            </div>
          </TableCell>
        )
      })}
    </TableRow>
  )
}

function AbsenceChip({
  absence,
  day,
  firstShown,
  editable,
  onOpen,
}: {
  absence: AbsenceRead
  day: string
  /** The week's first day: a vacation running into the week gets Fauli's face there. */
  firstShown: string
  editable: boolean
  onOpen: () => void
}) {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  const fauli = showAmbient && absence.kind === "vacation"
  const kindLabels = useAbsenceKindLabels()
  const label = useAbsenceLabel()(absence, day)
  const style = kindStyles[absence.kind]
  const part = partOn(absence, day)
  const face = fauli && !part && runPosition(absence, day, firstShown).start
  const content = (
    <>
      {face ? <VacationFace /> : <style.icon className="size-3 shrink-0" />}
      <span className="truncate">{kindLabels[absence.kind]}</span>
      <span className="font-mono">
        {part ? formatClockRange(part.start, part.end) : t("team.week.allDay")}
      </span>
    </>
  )
  const className = cn(
    "flex w-full min-w-0 flex-wrap items-center gap-x-1 rounded-sm px-1.5 py-0.5 text-left",
    style.tint,
    // Vacations that are over fade back.
    fauli && day < today() && "opacity-60",
  )
  if (fauli) {
    const trigger = editable ? (
      <CellButton className={className} aria-label={label} onClick={onOpen} />
    ) : (
      <span role="img" className={className} aria-label={label} />
    )
    return (
      <VacationTooltip absence={absence} trigger={trigger}>
        {content}
      </VacationTooltip>
    )
  }
  return (
    <Hint label={label}>
      {editable ? (
        <CellButton className={className} onClick={onOpen}>
          {content}
        </CellButton>
      ) : (
        <span className={className}>{content}</span>
      )}
    </Hint>
  )
}
