import type { DayCapacity } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { kindStyles, useAbsenceKindLabels } from "@/features/team/labels"
import { formatDurationInput } from "@/lib/format"
import { cn } from "@/lib/utils"

/** What a day off is, as text: the holiday, or each absence with its hours off ("Urlaub
 *  4:00") when part of the day; `null` on a normal day. */
export function useDayOffText(): (
  day: DayCapacity | undefined,
) => string | null {
  const kindLabels = useAbsenceKindLabels()
  return (day) => {
    if (!day) return null
    return (
      day.holiday ??
      (day.absences
        .map(
          (absence) =>
            `${kindLabels[absence.kind]}${absence.minutes ? ` ${formatDurationInput(absence.minutes)}` : ""}`,
        )
        .join(", ") ||
        null)
    )
  }
}

/** The day-off text with the first absence's icon (none for a holiday), small and muted. */
export function DayOffNote({
  day,
  iconOnPhones = false,
  className,
}: {
  day: DayCapacity | undefined
  /** Only the icon on phones, where a narrow column would cut the text. */
  iconOnPhones?: boolean
  className?: string
}) {
  const text = useDayOffText()(day)
  if (!day || !text) return null
  const kind = day.holiday === null ? day.absences[0]?.kind : undefined
  const Icon = kind && kindStyles[kind].icon
  return (
    <Hint label={text} whenCut>
      <span
        className={cn(
          "inline-flex max-w-full items-center gap-1 text-[0.6875rem] text-muted-foreground",
          className,
        )}
      >
        {Icon && <Icon aria-hidden className="size-3 shrink-0" />}
        <span
          className={cn("truncate", Icon && iconOnPhones && "max-sm:sr-only")}
        >
          {text}
        </span>
      </span>
    </Hint>
  )
}
