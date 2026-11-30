import { useTranslation } from "react-i18next"
import {
  Bar,
  BarChart,
  type BarShapeProps,
  CartesianGrid,
  Rectangle,
  XAxis,
  YAxis,
} from "recharts"

import type { ProjectTime } from "@/api/generated/model"
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart"
import { formatDuration } from "@/lib/format"

export const ROW_HEIGHT = 36
export const END_RADIUS: [number, number, number, number] = [0, 4, 4, 0]

/** Billable segments round their end only when nothing is stacked after them. */
function BillableShape(props: BarShapeProps) {
  const row = props.payload as { nonBillable: number }
  return <Rectangle {...props} radius={row.nonBillable > 0 ? 0 : END_RADIUS} />
}
export const AXIS_HEIGHT = 56 // x axis plus legend

/** Hours per project, stacked into billable and not billable. Values in minutes. */
export function ProjectHoursChart({ projects }: { projects: ProjectTime[] }) {
  const { t } = useTranslation()

  const config = {
    billable: {
      label: t("reports.billable"),
      color: "var(--chart-billable)",
    },
    nonBillable: {
      label: t("reports.nonBillable"),
      color: "var(--chart-non-billable)",
    },
  } satisfies ChartConfig

  const data = projects.map((row) => ({
    name: row.project.name,
    billable: row.billable_minutes,
    nonBillable: row.total_minutes - row.billable_minutes,
  }))

  return (
    <ChartContainer
      config={config}
      className="aspect-auto w-full"
      style={{ height: data.length * ROW_HEIGHT + AXIS_HEIGHT }}
    >
      <BarChart
        data={data}
        layout="vertical"
        margin={{ left: 0, right: 16 }}
        barCategoryGap={6}
      >
        <CartesianGrid horizontal={false} />
        <XAxis
          type="number"
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
          // Ticks at whole hours; the data is in minutes.
          tickFormatter={(minutes: number) => `${Math.round(minutes / 60)} h`}
          ticks={hourTicks(
            Math.max(0, ...data.map((row) => row.billable + row.nonBillable)),
          )}
        />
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
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => {
                const row = payload[0]?.payload as { name: string } | undefined
                return row ? row.name : ""
              }}
              formatter={(value, name) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="flex items-center gap-1.5">
                    <span
                      className="size-2.5 rounded-[2px]"
                      style={{
                        background: `var(--color-${String(name)})`,
                      }}
                    />
                    {config[name as keyof typeof config].label}
                  </span>
                  <span className="font-mono">
                    {formatDuration(Number(value))}
                  </span>
                </div>
              )}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        {/* The surface-colored stroke is the 2px gap between the stacked segments. */}
        <Bar
          dataKey="billable"
          stackId="hours"
          fill="var(--color-billable)"
          stroke="var(--card)"
          strokeWidth={2}
          maxBarSize={24}
          shape={BillableShape}
        />
        <Bar
          dataKey="nonBillable"
          stackId="hours"
          fill="var(--color-nonBillable)"
          stroke="var(--card)"
          strokeWidth={2}
          radius={END_RADIUS}
          maxBarSize={24}
        />
      </BarChart>
    </ChartContainer>
  )
}

/** Up to about six ticks on whole (and round) hours, up to `maxMinutes`. */
export function hourTicks(maxMinutes: number): number[] {
  const maxHours = Math.max(1, maxMinutes / 60)
  const step =
    [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(
      (candidate) => maxHours / candidate <= 6,
    ) ?? 1000
  const ticks: number[] = []
  for (let hours = 0; hours <= maxHours + step - 1e-9; hours += step) {
    ticks.push(hours * 60)
  }
  return ticks
}
