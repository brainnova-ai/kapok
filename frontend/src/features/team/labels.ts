import {
  CircleDotIcon,
  type LucideIcon,
  PalmtreeIcon,
  ThermometerIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import type { AbsenceKind, AbsenceRead } from "@/api/generated/model"
import { weekDays } from "@/lib/dates"
import { formatClockRange, formatWeekday } from "@/lib/format"

import { partOn } from "./calendar"

/** The absence types' names, with static keys for i18next-cli. */
export function useAbsenceKindLabels(): Record<AbsenceKind, string> {
  const { t } = useTranslation()
  return {
    vacation: t("absences.kind.vacation"),
    sick: t("absences.kind.sick"),
    other: t("absences.kind.other"),
  }
}

/** Icon and tint per absence type: never the color alone. */
export const kindStyles: Record<
  AbsenceKind,
  { icon: LucideIcon; tint: string }
> = {
  vacation: { icon: PalmtreeIcon, tint: "bg-status-done-bg text-status-done" },
  sick: { icon: ThermometerIcon, tint: "bg-destructive/15 text-destructive" },
  other: {
    icon: CircleDotIcon,
    tint: "bg-status-in-progress-bg text-status-in-progress",
  },
}

/** What an absence is on a day, e.g. "Urlaub 08:00–12:00: Arzt". */
export function useAbsenceLabel(): (
  absence: AbsenceRead,
  day: string,
) => string {
  const kindLabels = useAbsenceKindLabels()
  return (absence, day) => {
    const part = partOn(absence, day)
    const times = part ? ` ${formatClockRange(part.start, part.end)}` : ""
    const note = absence.note ? `: ${absence.note}` : ""
    return `${kindLabels[absence.kind]}${times}${note}`
  }
}

/** The weekdays' short names, Monday first (de-DE, like every date in the app). */
export const WEEKDAY_SHORT = weekDays("2024-01-01").map(formatWeekday)
