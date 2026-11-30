import type { ReactElement } from "react"
import { useTranslation } from "react-i18next"

import {
  useListAbsences,
  useListHolidays,
  useListTeamWorkSchedules,
} from "@/api/generated/capacity/capacity"
import type { AbsenceRead } from "@/api/generated/model"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useMascot } from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"
import { today } from "@/lib/dates"
import { formatDate, formatDayMonth, formatWeekday } from "@/lib/format"
import { firstName } from "@/lib/names"
import { cn } from "@/lib/utils"

import { daysBetween, nextVacation, returnDay, shiftDay } from "./vacation"

/** Fauli's vacation face (20px), on the first day of a vacation and in the legend. */
export function VacationFace({ className }: { className?: string }) {
  return <Sloth pose="facevac" scale={2} decorative className={className} />
}

/** "Nächster Urlaub: Mia ab 28.10.": the next vacation anyone starts, from today on.
 *  Hidden when there is none, or when Fauli is off. */
export function NextVacationChip() {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  const from = today()
  const absences = useListAbsences(
    { date_from: from, date_to: shiftDay(from, 365) },
    { query: { enabled: showAmbient } },
  )
  const next = showAmbient ? nextVacation(absences.data ?? [], from) : undefined
  if (!next) return null
  return (
    <span className="bg-status-done-bg text-foreground flex h-7 items-center gap-1.5 rounded-lg pr-2.5 pl-1 text-xs">
      <VacationFace />
      {t("mascot.team.next", {
        name: firstName(next.user.name),
        date: formatDayMonth(next.start_date),
      })}
    </span>
  )
}

/** "Mia hängt ab.": a vacation's dates, the day back and the days until it starts. */
function VacationCard({ absence }: { absence: AbsenceRead }) {
  const { t } = useTranslation()
  const schedules = useListTeamWorkSchedules()
  const dayAfter = shiftDay(absence.end_date, 1)
  const holidays = useListHolidays({
    date_from: dayAfter,
    date_to: shiftDay(dayAfter, 31),
  })
  const back = returnDay(
    absence.end_date,
    (schedules.data ?? []).filter(
      (schedule) => schedule.user.id === absence.user.id,
    ),
    new Set((holidays.data ?? []).map((holiday) => holiday.date)),
  )
  const until = daysBetween(today(), absence.start_date)
  const range =
    absence.start_date === absence.end_date
      ? formatDate(absence.start_date)
      : `${formatDayMonth(absence.start_date)} – ${formatDate(absence.end_date)}`
  return (
    <>
      <Sloth pose="vacation" scale={3} decorative />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-heading text-sm font-semibold">
          {t("mascot.team.hangingOut", { name: firstName(absence.user.name) })}
        </span>
        <span className="text-muted-foreground">
          {t("mascot.team.range", { range })}
        </span>
        <span className="text-muted-foreground">
          {t("mascot.team.back", {
            date: `${formatWeekday(back)}, ${formatDayMonth(back)}`,
          })}
        </span>
        {until > 0 && (
          <span className="text-muted-foreground mt-1 font-mono">
            {t("mascot.team.countdown", { count: until })}
          </span>
        )}
      </span>
    </>
  )
}

/** A vacation in the calendar with Fauli's card on hover and focus. `trigger` is the
 *  chip (a button when it can be edited); its label stays for screen readers. */
export function VacationTooltip({
  absence,
  trigger,
  children,
}: {
  absence: AbsenceRead
  trigger: ReactElement
  children?: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={trigger}>{children}</TooltipTrigger>
      <TooltipContent
        className={cn(
          "bg-popover text-popover-foreground ring-foreground/10 max-w-xs items-start gap-3 rounded-lg p-3 text-xs shadow-md ring-1",
          // The tooltip's arrow is drawn in the inverted tooltip color.
          "[&>[data-side]]:hidden",
        )}
      >
        <VacationCard absence={absence} />
      </TooltipContent>
    </Tooltip>
  )
}
