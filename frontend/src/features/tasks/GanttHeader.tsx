import { keepPreviousData, useQueries } from "@tanstack/react-query"
import { cn } from "cn"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"

import { getListHolidaysQueryOptions } from "@/api/generated/capacity/capacity"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { isWeekend } from "@/features/team/calendar"
import { isoWeek, startOfWeek } from "@/lib/dates"
import {
  formatDate,
  formatDayMonth,
  formatDayOfMonth,
  formatMonthLong,
  parseIsoDate,
} from "@/lib/format"

import type {
  GanttRange,
  GanttScale,
  GanttHeader as Header,
  HeaderCell,
  Zoom,
} from "./gantt"

// The time axis of the Gantt chart: the header with its periods, and the background behind
// the rows (week lines, weekends, holidays, today's band).

/** The holidays in the range by day, fetched per calendar year (the endpoint takes at most
 *  a year). They only shade the background, so the chart doesn't wait for them. */
export function useGanttHolidays(
  range: GanttRange,
): ReadonlyMap<string, string> {
  const first = Number(range.start.slice(0, 4))
  const last = Number(range.end.slice(0, 4))
  const years = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  const results = useQueries({
    queries: years.map((year) =>
      getListHolidaysQueryOptions(
        {
          date_from: maxDay(range.start, `${year}-01-01`),
          date_to: minDay(range.end, `${year}-12-31`),
        },
        { query: { placeholderData: keepPreviousData } },
      ),
    ),
  })
  return new Map(
    results.flatMap((result) =>
      (result.data ?? []).map((holiday) => [holiday.date, holiday.name]),
    ),
  )
}

const maxDay = (a: string, b: string) => (a > b ? a : b)
const minDay = (a: string, b: string) => (a < b ? a : b)

/** Every day of the range, in order. */
function rangeDays(range: GanttRange, scale: GanttScale): string[] {
  return Array.from({ length: range.days }, (_, index) =>
    scale.day(index * scale.pxPerDay),
  )
}

/** Weekends are shaded down to the week zoom; at month zoom (6 px a day) they'd only stripe
 *  the chart. Holidays are shaded at every zoom. */
function shaded(
  day: string,
  zoom: Zoom,
  holidays: ReadonlyMap<string, string>,
): boolean {
  return holidays.has(day) || (zoom !== "month" && isWeekend(day))
}

/** The week cells: the top row at week zoom, the bottom row at month zoom. Their lines run
 *  through the whole chart. */
function weekCells(header: Header): HeaderCell[] {
  return header.top[0]?.unit === "week" ? header.top : header.bottom
}

function cellLabel(t: TFunction, cell: HeaderCell, top: boolean): string {
  switch (cell.unit) {
    case "month":
      return formatMonthLong(cell.start)
    case "week":
      // On top, with the week's Monday: "KW 41 · 05.10."; at month zoom (a week is 42 px)
      // just its number.
      return top
        ? t("tasks.gantt.weekOf", {
            number: isoWeek(cell.start),
            date: formatDayMonth(startOfWeek(parseIsoDate(cell.start))),
          })
        : String(isoWeek(cell.start))
    case "day":
      return formatDayOfMonth(cell.start)
  }
}

interface AxisProps {
  range: GanttRange
  scale: GanttScale
  zoom: Zoom
  holidays: ReadonlyMap<string, string>
  today: string
}

/** Two rows: the periods (sticky labels, so a long period keeps its name in view) over the
 *  zoom's units, with weekends, holidays and today's band as in the chart below. A
 *  holiday's name is in a tooltip on its day. */
export function GanttHeader({
  header,
  range,
  scale,
  zoom,
  holidays,
  today,
}: AxisProps & { header: Header }) {
  const { t } = useTranslation()
  const inRange = today >= range.start && today <= range.end
  return (
    <div className="relative" style={{ width: scale.width }}>
      <div className="relative h-7">
        {header.top.map((cell) => (
          <div
            key={cell.start}
            className="absolute inset-y-0 flex items-end overflow-clip border-l pb-0.5"
            style={{ left: cell.x, width: cell.width }}
          >
            {/* Sticks to the label column while its period scrolls by. */}
            {!cell.cut && (
              <span className="text-heading sticky left-(--gantt-labels) px-2 font-mono text-xs whitespace-nowrap">
                {cellLabel(t, cell, true)}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="relative h-8">
        {rangeDays(range, scale).map((day) => {
          const holiday = holidays.get(day)
          if (holiday !== undefined) {
            return (
              <Tooltip key={day}>
                <TooltipTrigger
                  render={
                    <span
                      role="img"
                      aria-label={`${holiday}, ${formatDate(day)}`}
                      className="bg-muted absolute inset-y-0"
                      style={{
                        left: scale.x(day),
                        width: scale.pxPerDay,
                      }}
                    />
                  }
                />
                <TooltipContent>
                  {holiday} · {formatDate(day)}
                </TooltipContent>
              </Tooltip>
            )
          }
          if (!shaded(day, zoom, holidays)) return null
          return (
            <span
              key={day}
              className="bg-muted absolute inset-y-0"
              style={{ left: scale.x(day), width: scale.pxPerDay }}
            />
          )
        })}
        {inRange && <TodayBand scale={scale} today={today} />}
        {weekCells(header).map((cell) => (
          <div
            key={cell.start}
            className="pointer-events-none absolute inset-y-0 border-l"
            style={{ left: cell.x }}
          />
        ))}
        {header.bottom.map((cell) => (
          <div
            key={cell.start}
            // Over the holidays, but lets the pointer through to their tooltips.
            className={cn(
              "text-muted-foreground pointer-events-none absolute inset-y-0 flex overflow-clip font-mono text-[0.6875rem]",
              cell.unit === "day"
                ? "items-center justify-center leading-none"
                : "items-center px-1.5",
              cell.unit === "day" &&
                cell.start === today &&
                "text-heading font-semibold",
            )}
            style={{ left: cell.x, width: cell.width }}
          >
            {!cell.cut && (
              <span className="whitespace-nowrap">
                {cellLabel(t, cell, false)}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Week lines, weekends and holidays shaded, and a band for today. Behind the rows, as
 *  tall as all of them. */
export function GanttBackground({
  header,
  range,
  scale,
  zoom,
  holidays,
  today,
}: AxisProps & { header: Header }) {
  const inRange = today >= range.start && today <= range.end
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-y-0"
      style={{ width: scale.width }}
    >
      {rangeDays(range, scale)
        .filter((day) => shaded(day, zoom, holidays))
        .map((day) => (
          <div
            key={day}
            className="bg-muted absolute inset-y-0"
            style={{ left: scale.x(day), width: scale.pxPerDay }}
          />
        ))}
      {inRange && <TodayBand scale={scale} today={today} />}
      {weekCells(header).map((cell) => (
        <div
          key={cell.start}
          className="border-border/70 absolute inset-y-0 border-l"
          style={{ left: cell.x }}
        />
      ))}
    </div>
  )
}

/** Today's column, through the header and the rows. */
function TodayBand({ scale, today }: { scale: GanttScale; today: string }) {
  return (
    <div
      aria-hidden
      data-today
      className="bg-gantt-today pointer-events-none absolute inset-y-0"
      style={{ left: scale.x(today), width: scale.pxPerDay }}
    />
  )
}
