import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

import { useGetCapacity } from "@/api/generated/capacity/capacity"
import type { DayCapacity, GetCapacityParams } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Skeleton } from "@/components/ui/skeleton"
import { weekComplete } from "@/features/mascot/moments"
import { useMascot } from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"
import { useAbsenceKindLabels, WEEKDAY_SHORT } from "@/features/team/labels"
import { isoWeek } from "@/lib/dates"
import {
  formatBalance,
  formatDuration,
  formatDurationInput,
} from "@/lib/format"
import { cn } from "@/lib/utils"

/** One person's capacity for the week shown (one request, shared by every part and the
 *  chart); none without `userId`. The previous week stays on screen while the next loads,
 *  but not another person's. */
export function useWeekCapacity(userId: string | undefined, days: string[]) {
  return useGetCapacity(
    {
      user_id: userId ?? "",
      date_from: days[0] ?? "",
      date_to: days.at(-1) ?? "",
    },
    {
      query: {
        enabled: userId !== undefined,
        placeholderData: (previous, previousQuery) =>
          (previousQuery?.queryKey[1] as GetCapacityParams | undefined)
            ?.user_id === userId
            ? previous
            : undefined,
      },
    },
  )
}

/** The week at a glance, next to its navigation: target, logged, the week's difference
 *  and the running overtime balance. Nothing without weekly hours. */
export function CapacityTotals({
  userId,
  days,
}: {
  userId: string
  days: string[]
}) {
  const { t } = useTranslation()
  const capacity = useWeekCapacity(userId, days)
  const data = capacity.data
  if (!data?.has_schedule) return null

  return (
    <dl className="ml-auto flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
      <div className="flex gap-1.5">
        <dt className="text-muted-foreground">{t("capacity.weekTarget")}</dt>
        <dd className="font-mono">{formatDuration(data.capacity_minutes)}</dd>
      </div>
      <div className="flex gap-1.5">
        <dt className="text-muted-foreground">{t("capacity.weekLogged")}</dt>
        <dd className="font-mono">{formatDuration(data.logged_minutes)}</dd>
      </div>
      <div className="flex gap-1.5">
        <dt className="text-muted-foreground">
          {t("capacity.weekDifference")}
        </dt>
        <dd
          className={cn(
            "font-mono",
            data.balance_minutes < 0 && "text-destructive",
          )}
        >
          {formatBalance(data.balance_minutes)}
        </dd>
      </div>
      <div className="flex gap-1.5">
        <dt className="font-medium">{t("capacity.overtime")}</dt>
        <dd
          className={cn(
            "font-mono font-semibold",
            data.balance_after < 0 && "text-destructive",
          )}
        >
          {formatBalance(data.balance_after)}
        </dd>
      </div>
    </dl>
  )
}

/** From Friday on, when your own current week reaches its target: a note with a happy
 *  Fauli (only when Fauli shows for successes). Never about overtime. */
export function WeekCompleteNote({
  userId,
  days,
}: {
  userId: string
  days: string[]
}) {
  const { t } = useTranslation()
  const { showSuccess } = useMascot()
  const capacity = useWeekCapacity(userId, days)
  const data = capacity.data
  // The previous week stays on screen while the next loads: only this week's numbers count.
  if (!showSuccess || !data?.has_schedule || data.days[0]?.date !== days[0])
    return null
  if (
    !weekComplete({
      days,
      targetMinutes: data.capacity_minutes,
      loggedMinutes: data.logged_minutes,
    })
  )
    return null

  return (
    <p className="bg-status-done-bg flex items-center gap-3 rounded-lg px-3 py-2 text-sm">
      <Sloth pose="happy" scale={3} decorative />
      {t("mascot.timesheet.weekComplete", { number: isoWeek(days[0] ?? "") })}
    </p>
  )
}

/** The target hours per day, under the week's chart, with holidays and absences named.
 *  Without weekly hours, a hint where to set them. */
export function CapacityDays({
  userId,
  days,
  isMe,
}: {
  userId: string
  days: string[]
  isMe: boolean
}) {
  const { t } = useTranslation()
  const kindLabels = useAbsenceKindLabels()
  const capacity = useWeekCapacity(userId, days)

  if (capacity.isPending) return <Skeleton className="h-12 w-full" />
  if (!capacity.data) return null
  const data = capacity.data

  if (!data.has_schedule) {
    return (
      <p className="text-muted-foreground text-sm">
        {isMe ? t("capacity.noScheduleMine") : t("capacity.noSchedule")}{" "}
        <Link to="/team" className="text-foreground underline">
          {t("capacity.setSchedule")}
        </Link>
      </p>
    )
  }

  // The holiday, or each absence with its hours off ("Urlaub 4:00") when part of the day.
  const note = (day: DayCapacity): string | null =>
    day.holiday ??
    (day.absences
      .map(
        (absence) =>
          `${kindLabels[absence.kind]}${absence.minutes ? ` ${formatDurationInput(absence.minutes)}` : ""}`,
      )
      .join(", ") ||
      null)

  return (
    <div className="grid grid-cols-[4rem_repeat(7,minmax(0,1fr))] gap-x-2 border-y py-2 text-xs">
      <span className="text-muted-foreground font-medium">
        {t("capacity.target")}
      </span>
      {data.days.map((day, index) => (
        <span key={day.date} className="flex min-w-0 flex-col">
          <span className="text-muted-foreground">{WEEKDAY_SHORT[index]}</span>
          <span
            className={cn(
              "font-mono",
              day.capacity_minutes === 0 && "text-muted-foreground",
            )}
          >
            {day.capacity_minutes
              ? formatDurationInput(day.capacity_minutes)
              : "–"}
          </span>
          {note(day) && (
            <Hint label={note(day) ?? undefined} whenCut>
              <span className="text-muted-foreground truncate">
                {note(day)}
              </span>
            </Hint>
          )}
        </span>
      ))}
    </div>
  )
}
