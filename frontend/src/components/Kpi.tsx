import { cn } from "cn"

import { Card, CardContent } from "@/components/ui/card"

/** A key figure; `highlight` marks the one that matters most (at most one per view). */
export function Kpi({
  label,
  value,
  note,
  highlight = false,
  valueClassName,
  children,
}: {
  label: string
  value: string
  note?: React.ReactNode
  highlight?: boolean
  /** e.g. the margin's tone (red for a loss). */
  valueClassName?: string
  /** Between the value and the note, e.g. a progress bar. */
  children?: React.ReactNode
}) {
  const secondary = highlight
    ? "text-primary-foreground/75"
    : "text-muted-foreground"
  return (
    <Card
      size="sm"
      className={cn(
        highlight && "bg-primary text-primary-foreground ring-primary",
      )}
    >
      <CardContent className="flex flex-col gap-1">
        <span className={cn("text-sm", secondary)}>{label}</span>
        <span
          className={cn(
            "font-mono text-2xl font-semibold tracking-tight",
            highlight && "text-primary-foreground",
            valueClassName,
          )}
        >
          {value}
        </span>
        {children}
        {note && (
          <span className={cn("truncate text-xs", secondary)}>{note}</span>
        )}
      </CardContent>
    </Card>
  )
}
