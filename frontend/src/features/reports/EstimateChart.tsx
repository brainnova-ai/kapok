import { useTranslation } from "react-i18next"
import {
  Bar,
  BarChart,
  type BarShapeProps,
  LabelList,
  type LabelProps,
  Rectangle,
  XAxis,
  YAxis,
} from "recharts"

import type { ProjectEstimate } from "@/api/generated/model"
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart"
import { formatDuration } from "@/lib/format"
import { cn } from "@/lib/utils"

import {
  type EstimateRow,
  estimateRows,
  type LabelTone,
  placeLabels,
} from "./estimateRows"
import { END_RADIUS, ROW_HEIGHT } from "./ProjectHoursChart"

const LEGEND_HEIGHT = 32 // no x axis, just the legend
const SEGMENTS = ["logged", "over", "open"] as const
type Segment = (typeof SEGMENTS)[number]

/** Each segment rounds its end only when it is the last one with a value. Recharts calls
 *  a shape as a plain function, so this is a render function, not a component. */
function segmentShape(segment: Segment) {
  return (props: BarShapeProps) => {
    const row = props.payload as EstimateRow
    const after = SEGMENTS.slice(SEGMENTS.indexOf(segment) + 1)
    const last = after.every((next) => row[next] === 0)
    return <Rectangle {...props} radius={last ? END_RADIUS : 0} />
  }
}

// Text color per background: light on the teal and red, dark on the light rest.
const toneClass: Record<LabelTone, string> = {
  onLogged: "fill-card",
  onOver: "fill-card",
  onOpen: "fill-foreground",
  outside: "fill-foreground",
}

// Inter with tabular figures at 12px: about 7px per character ("12:30 h" = 49px).
const textWidth = (text: string) => text.length * 7

/** All numbers of one bar, drawn once from its last segment (whose box gives the scale).
 *  Passed as an element, so Recharts adds the label props to `segment` and `data`. */
function RowLabels({
  segment,
  data,
  ...props
}: LabelProps & { segment: Segment; data: EstimateRow[] }) {
  const row = data[Number(props.index)]
  const value = row?.[segment] ?? 0
  const width = Number(props.width ?? 0)
  if (!row || value === 0 || width <= 0 || lastSegment(row) !== segment)
    return null
  const pxPerMinute = width / value
  const barEnd = Number(props.x ?? 0) + width
  const y = Number(props.y ?? 0) + Number(props.height ?? 0) / 2
  return (
    <g>
      {placeLabels(
        row,
        { start: barEnd - row.end * pxPerMinute, pxPerMinute },
        textWidth,
        formatDuration,
      ).map((label) => (
        <text
          // Two labels can share a tone (both in the red), never a position.
          key={label.x}
          x={label.x}
          y={y}
          textAnchor={label.anchor}
          dominantBaseline="central"
          className={cn("font-mono text-xs", toneClass[label.tone])}
        >
          {label.text}
        </text>
      ))}
    </g>
  )
}

function lastSegment(row: EstimateRow): Segment {
  return row.open > 0 ? "open" : row.over > 0 ? "over" : "logged"
}

/** Logged hours per project against its estimate: the light rest of the bar is what's
 *  still open, red what went over. All time ever logged, whatever the report's range. */
export function EstimateChart({ estimates }: { estimates: ProjectEstimate[] }) {
  const { t } = useTranslation()
  const data = estimateRows(estimates)

  const config = {
    logged: {
      label: t("reports.estimateChart.logged"),
      color: "var(--chart-estimate-logged)",
    },
    over: {
      label: t("reports.estimateChart.over"),
      color: "var(--chart-estimate-over)",
    },
    open: {
      label: t("reports.estimateChart.open"),
      color: "var(--chart-estimate-open)",
    },
  } satisfies ChartConfig

  return (
    <ChartContainer
      config={config}
      className="aspect-auto w-full"
      style={{ height: data.length * ROW_HEIGHT + LEGEND_HEIGHT }}
    >
      <BarChart
        data={data}
        layout="vertical"
        // Room for the end labels.
        margin={{ left: 0, right: 64 }}
        barCategoryGap={6}
      >
        {/* No scale: the bars carry their own numbers. */}
        <XAxis type="number" domain={[0, "dataMax"]} hide />
        <YAxis
          type="category"
          dataKey="name"
          tickLine={false}
          axisLine={false}
          width={140}
          tickFormatter={(name: string) =>
            name.length > 20 ? `${name.slice(0, 19)}…` : name
          }
        />
        <ChartTooltip
          cursor={false}
          content={(props) => (
            <ChartTooltipContent
              active={props.active}
              label={props.label}
              // Only the segments the bar has (never both open and over).
              payload={props.payload?.filter((item) => Number(item.value) > 0)}
              labelFormatter={(_, payload) => {
                const row = payload[0]?.payload as EstimateRow | undefined
                return row
                  ? t("reports.estimateChart.tooltipTitle", {
                      name: row.name,
                      estimate: formatDuration(row.estimate),
                    })
                  : ""
              }}
              formatter={(value, name) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="flex items-center gap-1.5">
                    <span
                      className="size-2.5 rounded-[2px]"
                      style={{ background: `var(--color-${String(name)})` }}
                    />
                    {config[name as Segment].label}
                  </span>
                  <span className="font-mono">
                    {formatDuration(Number(value))}
                  </span>
                </div>
              )}
            />
          )}
        />
        <ChartLegend content={<ChartLegendContent />} />
        {/* The surface-colored stroke is the 2px gap between the segments. */}
        {SEGMENTS.map((segment) => (
          <Bar
            key={segment}
            dataKey={segment}
            stackId="estimate"
            fill={`var(--color-${segment})`}
            stroke="var(--card)"
            strokeWidth={2}
            maxBarSize={24}
            shape={segmentShape(segment)}
          >
            <LabelList
              dataKey={segment}
              content={<RowLabels segment={segment} data={data} />}
            />
          </Bar>
        ))}
      </BarChart>
    </ChartContainer>
  )
}
