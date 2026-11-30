import { PencilIcon } from "lucide-react"
import { useId } from "react"
import { useTranslation } from "react-i18next"
import {
  Bar,
  BarChart,
  type BarShapeProps,
  Rectangle,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts"

import type {
  AbsenceKind,
  AbsenceRead,
  DayCapacity,
} from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart"
import { isWeekend } from "@/features/team/calendar"
import {
  kindStyles,
  useAbsenceKindLabels,
  useAbsenceLabel,
} from "@/features/team/labels"
import {
  formatDate,
  formatDayMonth,
  formatDuration,
  formatWeekday,
} from "@/lib/format"
import { cn } from "@/lib/utils"

import {
  capacityByDate,
  chartSeries,
  dayOff,
  isFreeDay,
  type Timesheet,
} from "./timesheet"

const COLORS = [
  "var(--chart-project-1)",
  "var(--chart-project-2)",
  "var(--chart-project-3)",
  "var(--chart-project-4)",
]
const WORKDAY_MINUTES = 8 * 60
const TOP_RADIUS: [number, number, number, number] = [4, 4, 0, 0]
/** The hours an absence takes off a day: a hatched block on top of the logged ones (the
 *  whole target on a day off), striped in the absence's color. */
const OFF = "off"
const KIND_COLORS: Record<AbsenceKind, string> = {
  vacation: "var(--status-done)",
  sick: "var(--destructive)",
  other: "var(--status-in-progress)",
}

/**
 * One person's week as a bar per day, stacked by project. Days without a target
 * (weekend, holiday, whole day off) are grey; the hours off on a partial day sit on top
 * as a dashed block, so both together reach the target. The strip below the bars holds
 * the day totals and the person's absences; clicking a day logs time on it, and an
 * absence opens to change it.
 */
export function TimesheetChart({
  days,
  sheet,
  capacityDays,
  hasSchedule = false,
  onLogDay,
  absences = [],
  onAbsence,
}: {
  days: string[]
  sheet: Timesheet
  /** The week's holidays, absences and targets, when loaded. */
  capacityDays?: DayCapacity[]
  /** Whether the weekly hours say which days are free (otherwise the weekend is). */
  hasSchedule?: boolean
  /** Omitted when the viewer may not log time on this sheet. */
  onLogDay?: (day: string) => void
  /** The person's absences in the week, shown under their days. */
  absences?: AbsenceRead[]
  /** Opens an absence of the day (omitted when the viewer may not change it). */
  onAbsence?: (day: string, absence: AbsenceRead) => void
}) {
  const { t } = useTranslation()
  const kindLabels = useAbsenceKindLabels()
  const absenceLabel = useAbsenceLabel()
  const series = chartSeries(sheet.projects, COLORS.length)
  const byDate = capacityByDate(capacityDays)
  const hatch = useId()
  const offMinutes = days.map((day) => {
    const capacity = byDate.get(day)
    const off = dayOff(capacity)
    if (!off || !capacity) return 0
    if (!off.whole) return off.minutes
    // A holiday stays a grey day; a whole day off is the day's target, or without
    // weekly hours a workday (none on a free day).
    if (capacity.holiday !== null) return 0
    if (capacity.scheduled_minutes > 0) return capacity.scheduled_minutes
    return hasSchedule || isWeekend(day) ? 0 : WORKDAY_MINUTES
  })
  const offKinds = days.map((day) => byDate.get(day)?.absences[0]?.kind)
  const hasOff = offMinutes.some((minutes) => minutes > 0)

  const config: ChartConfig = Object.fromEntries(
    series.map((row, index) => [
      row.key,
      {
        label: row.project?.name ?? t("timesheet.otherProjects"),
        color: COLORS[index] ?? "var(--chart-project-other)",
      },
    ]),
  )
  config[OFF] = { label: t("timesheet.dayOff"), color: "var(--muted)" }
  const data = days.map((day, index) => ({
    day,
    ...Object.fromEntries(series.map((row) => [row.key, row.days[index] ?? 0])),
    [OFF]: offMinutes[index] ?? 0,
  }))

  /** Only the topmost segment of a day rounds its end. Recharts calls a shape as a plain
   *  function, so this is a render function, not a component. */
  function segmentShape(index: number) {
    const above = [...series.slice(index + 1).map((row) => row.key), OFF]
    return (props: BarShapeProps) => {
      const row = props.payload as Record<string, number>
      const isTop = above.every((key) => !row[key])
      return <Rectangle {...props} radius={isTop ? TOP_RADIUS : 0} />
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        {/* The stripes of the absence bars, one color per kind. */}
        <svg aria-hidden className="absolute size-0">
          <defs>
            {(Object.keys(KIND_COLORS) as AbsenceKind[]).map((kind) => (
              <pattern
                key={kind}
                id={`${hatch}-${kind}`}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="6" height="6" fill="var(--background)" />
                <rect width="2.5" height="6" fill={KIND_COLORS[kind]} />
              </pattern>
            ))}
          </defs>
        </svg>
        {/* Free days shaded behind the bars and the strip (not a day off with its bar);
            both split the width into 7. */}
        <div aria-hidden className="absolute inset-0 grid grid-cols-7">
          {days.map((day, index) => (
            <div
              key={day}
              className={cn(
                isFreeDay(day, byDate.get(day), hasSchedule) &&
                  !offMinutes[index] &&
                  "bg-muted/50",
              )}
            />
          ))}
        </div>
        <ChartContainer
          config={config}
          className="relative aspect-auto h-44 w-full"
        >
          <BarChart
            data={data}
            margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
            barCategoryGap="30%"
            className={cn(onLogDay && "cursor-pointer")}
            onClick={(state) => {
              const day = days[Number(state.activeIndex)]
              if (onLogDay && day) onLogDay(day)
            }}
          >
            <XAxis dataKey="day" hide />
            {/* Always tall enough for a full workday, so short days look short. */}
            <YAxis
              hide
              domain={[0, (max: number) => Math.max(max, WORKDAY_MINUTES)]}
            />
            <ReferenceLine
              y={WORKDAY_MINUTES}
              stroke="var(--border)"
              strokeDasharray="4 4"
              label={{
                value: formatDuration(WORKDAY_MINUTES),
                position: "insideTopLeft",
                className: "fill-muted-foreground",
                fontSize: 11,
              }}
            />
            <ChartTooltip
              cursor={{ fill: "var(--muted)" }}
              content={({ active, payload, label }) => (
                <ChartTooltipContent
                  active={active}
                  label={label}
                  // Projects without time that day stay out of the tooltip.
                  payload={payload?.filter((item) => Number(item.value) > 0)}
                  indicator="dot"
                  labelFormatter={(_, payload) => {
                    const day = (payload[0]?.payload as { day?: string })?.day
                    return day ? formatDate(day) : ""
                  }}
                  formatter={(value, name, item) => (
                    <div className="flex w-full items-center justify-between gap-4">
                      <span className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "size-2.5 shrink-0 rounded-[2px]",
                            name === OFF &&
                              "border-muted-foreground border border-dashed",
                          )}
                          style={{ background: `var(--color-${String(name)})` }}
                        />
                        {/* The hours off say what they are ("Sonstiges"). */}
                        {name === OFF
                          ? byDate
                              .get((item.payload as { day: string }).day)
                              ?.absences.map(
                                (absence) => kindLabels[absence.kind],
                              )
                              .join(", ") || config[OFF]?.label
                          : config[String(name)]?.label}
                      </span>
                      <span className="font-mono">
                        {formatDuration(Number(value))}
                      </span>
                    </div>
                  )}
                />
              )}
            />
            {/* The surface-colored stroke is the 2px gap between the stacked segments. */}
            {series.map((row, index) => (
              <Bar
                key={row.key}
                dataKey={row.key}
                stackId="day"
                fill={`var(--color-${row.key})`}
                stroke="var(--background)"
                strokeWidth={2}
                maxBarSize={56}
                shape={segmentShape(index)}
                isAnimationActive={false}
              />
            ))}
            {hasOff && (
              <Bar
                dataKey={OFF}
                stackId="day"
                maxBarSize={56}
                shape={(props: BarShapeProps) => {
                  const kind =
                    offKinds[
                      days.indexOf((props.payload as { day: string }).day)
                    ]
                  return (
                    <Rectangle
                      {...props}
                      radius={TOP_RADIUS}
                      fill={kind ? `url(#${hatch}-${kind})` : "var(--muted)"}
                      stroke={
                        kind ? KIND_COLORS[kind] : "var(--muted-foreground)"
                      }
                      strokeWidth={1.5}
                    />
                  )
                }}
                isAnimationActive={false}
              />
            )}
          </BarChart>
        </ChartContainer>

        <div className="relative grid grid-cols-7 border-t">
          {days.map((day, index) => {
            const minutes = sheet.dayTotals[index] ?? 0
            const content = (
              <>
                <span className="font-medium">{formatWeekday(day)}</span>
                <span className="text-muted-foreground font-mono text-xs">
                  {formatDayMonth(day)}
                </span>
                <span
                  className={cn(
                    "font-mono",
                    minutes > 0
                      ? "font-semibold"
                      : "text-muted-foreground font-normal",
                  )}
                >
                  {minutes > 0 ? formatDuration(minutes) : "–"}
                </span>
              </>
            )
            const className = cn(
              "flex w-full flex-col items-center gap-0.5 py-2 text-sm leading-tight",
            )
            const off = absences.filter(
              (absence) => absence.start_date <= day && day <= absence.end_date,
            )
            return (
              <div key={day} className="flex flex-col">
                {onLogDay ? (
                  <button
                    type="button"
                    className={cn(className, "hover:bg-accent")}
                    aria-label={t("timesheet.logOn", { date: formatDate(day) })}
                    onClick={() => onLogDay(day)}
                  >
                    {content}
                  </button>
                ) : (
                  <div className={className}>{content}</div>
                )}
                {/* The absences of the day: open to change them. */}
                {off.map((absence) => {
                  const { icon: Icon } = kindStyles[absence.kind]
                  const label = (
                    <>
                      <Icon className="size-3 shrink-0" />
                      <span className="truncate">
                        {kindLabels[absence.kind]}
                      </span>
                    </>
                  )
                  const classes =
                    "text-muted-foreground flex items-center justify-center gap-1 px-1 pb-1.5 text-xs"
                  return onAbsence ? (
                    <Hint key={absence.id} label={absenceLabel(absence, day)}>
                      <button
                        type="button"
                        className={cn(
                          classes,
                          "group hover:bg-accent hover:text-foreground",
                        )}
                        aria-label={t("timesheet.editAbsence", {
                          absence: absenceLabel(absence, day),
                        })}
                        onClick={() => onAbsence(day, absence)}
                      >
                        {label}
                        {/* Says on hover that the absence can be changed here. */}
                        <PencilIcon
                          aria-hidden
                          className="size-3 shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                        />
                      </button>
                    </Hint>
                  ) : (
                    <Hint key={absence.id} label={absenceLabel(absence, day)}>
                      <span className={classes}>{label}</span>
                    </Hint>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 text-sm">
        {series.length > 0 ? (
          <ul className="flex flex-wrap gap-x-5 gap-y-1">
            {series.map((row) => (
              <li key={row.key} className="flex items-center gap-1.5">
                <span
                  className="size-2.5 shrink-0 rounded-[2px]"
                  style={{ background: config[row.key]?.color }}
                />
                <span>{config[row.key]?.label}</span>
                <span className="text-muted-foreground font-mono">
                  {formatDuration(row.total)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t("timesheet.empty")}</p>
        )}
        <p className="flex items-baseline gap-2">
          <span className="text-muted-foreground">{t("timesheet.total")}</span>
          <span className="font-mono font-semibold">
            {formatDuration(sheet.total)}
          </span>
        </p>
      </div>
    </div>
  )
}
