import { cn } from "cn"
import { CalendarIcon, CircleAlertIcon, ClockIcon, XIcon } from "lucide-react"
import { useState } from "react"
import { de } from "react-day-picker/locale"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { formatDate, parseIsoDate, toIsoDate } from "@/lib/format"

/** A day as "YYYY-MM-DD" (or null), picked from a calendar. The calendar is always German,
 *  like every date in the app. */
export function DatePicker({
  value,
  onChange,
  id,
  label,
  emptyLabel,
  disabled = false,
  clearable = true,
  tone,
  open: openProp,
  onOpenChange,
}: {
  value: string | null
  onChange: (value: string | null) => void
  id?: string
  /** Controls the calendar's open state (e.g. the `d` shortcut); own state when left out. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Accessible name of the trigger, e.g. "Fällig am". */
  label: string
  /** The button's text while there is no date, e.g. "Fällig" in the bulk bar where the
   *  button is an action (default: a muted "No date"). */
  emptyLabel?: string
  disabled?: boolean
  /** Shows an "x" that removes the date; off where a date is required. */
  clearable?: boolean
  /** For due dates: red when overdue, orange when due soon (see `dueState`). */
  tone?: "overdue" | "soon" | null
}) {
  const { t } = useTranslation()
  const ToneIcon =
    tone === "overdue"
      ? CircleAlertIcon
      : tone === "soon"
        ? ClockIcon
        : CalendarIcon
  const toneLabel =
    tone === "overdue"
      ? t("tasks.overdue")
      : tone === "soon"
        ? t("tasks.dueSoon")
        : null
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openProp ?? ownOpen
  const setOpen = (next: boolean) => {
    setOwnOpen(next)
    onOpenChange?.(next)
  }
  const selected = value ? parseIsoDate(value) : undefined

  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              id={id}
              variant="outline"
              size="sm"
              disabled={disabled}
              aria-label={toneLabel ? `${label}, ${toneLabel}` : label}
              className={cn(
                "justify-start font-normal",
                tone === "overdue" &&
                  "border-destructive/40 text-destructive hover:text-destructive",
                tone === "soon" &&
                  "bg-cta/20 text-heading hover:bg-cta/30 border-transparent",
              )}
            />
          }
        >
          <ToneIcon
            data-icon="inline-start"
            className={cn(tone === "soon" && "text-cta-hover")}
          />
          {value ? (
            <span className="font-mono">{formatDate(value)}</span>
          ) : emptyLabel ? (
            <span>{emptyLabel}</span>
          ) : (
            <span className="text-muted-foreground">{t("tasks.noDate")}</span>
          )}
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            locale={de}
            selected={selected}
            defaultMonth={selected}
            onSelect={(date) => {
              // Clicking the chosen day again keeps it (the calendar would clear it);
              // the date is removed with the "x" next to it.
              if (date) onChange(toIsoDate(date))
              setOpen(false)
            }}
          />
        </PopoverContent>
      </Popover>
      {clearable && value && (
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label={t("tasks.clearDate", { label })}
          onClick={() => onChange(null)}
        >
          <XIcon />
        </Button>
      )}
    </div>
  )
}
