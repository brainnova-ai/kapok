import {
  CalendarIcon,
  CheckIcon,
  ChevronRightIcon,
  ListPlusIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { useTranslation } from "react-i18next"

import {
  useGetCalendarConnection,
  useListCalendarEvents,
} from "@/api/generated/calendar/calendar"
import type { AppointmentRead } from "@/api/generated/model"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatDate, formatDuration } from "@/lib/format"
import { connectHref } from "./CalendarDialog"

// Per browser: whether the list is open (it starts folded).
const OPEN_KEY = "kapok.appointments-open"

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === "true"
  } catch {
    return false
  }
}

function storeOpen(open: boolean) {
  try {
    localStorage.setItem(OPEN_KEY, String(open))
  } catch {
    // Storage may be unavailable (private mode); then it lasts for this page only.
  }
}

/** "09:00–09:15" for an appointment (the API sends local time). */
export function appointmentTime(appointment: AppointmentRead): string {
  return `${appointment.start.slice(11, 16)}–${appointment.end.slice(11, 16)}`
}

/** Your appointments of the week from your Google Calendar, under the timesheet: book one
 *  as time (prefilled; a repeating one with the task its last occurrence went on) or make
 *  it a task. Without a connected calendar, a hint to connect it. */
export function CalendarAppointments({
  first,
  last,
  onBook,
  onCreateTask,
}: {
  first: string
  last: string
  onBook: (appointment: AppointmentRead) => void
  onCreateTask: (appointment: AppointmentRead) => void
}) {
  const { t } = useTranslation()
  const connection = useGetCalendarConnection()
  const connected = connection.data?.connected === true
  const events = useListCalendarEvents(
    { date_from: first, date_to: last },
    { query: { enabled: connected } },
  )

  const [open, setOpen] = useState(readOpen)

  if (!connection.data?.available) return null

  const reconnect = events.data?.error === "calendar_reconnect"
  const appointments = events.data?.appointments ?? []
  const unbooked = appointments.filter((a) => a.entry_ids.length === 0).length
  const connect = (label: string) => (
    <a
      href={connectHref(window.location)}
      className={buttonVariants({ variant: "outline", size: "sm" })}
    >
      {label}
    </a>
  )

  let content: ReactNode
  if (!connected) {
    content = (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-muted-foreground text-sm">
          {t("appointments.notConnected")}
        </p>
        {connect(t("calendar.connect"))}
      </div>
    )
  } else if (events.isPending) {
    content = <Skeleton className="h-16 w-full" />
  } else if (events.isError || events.data.error) {
    content = (
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>
          {reconnect
            ? t("calendar.errors.reconnect")
            : t("appointments.readFailed")}
        </AlertTitle>
        {reconnect && (
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t("appointments.reconnectHint")}
            {connect(t("calendar.reconnect"))}
          </AlertDescription>
        )}
      </Alert>
    )
  } else if (appointments.length === 0) {
    content = (
      <p className="text-muted-foreground text-sm">{t("appointments.none")}</p>
    )
  } else {
    content = (
      <div className="border-y">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-28">{t("time.fields.date")}</TableHead>
              <TableHead className="w-28">{t("appointments.time")}</TableHead>
              <TableHead>{t("appointments.appointment")}</TableHead>
              <TableHead className="w-24 text-right">
                {t("time.fields.duration")}
              </TableHead>
              <TableHead className="w-56">
                <span className="sr-only">{t("appointments.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {appointments.map((appointment, index) => (
              <AppointmentRow
                key={appointment.id}
                appointment={appointment}
                // The day only on its first appointment.
                showDate={
                  index === 0 ||
                  appointments[index - 1]?.work_date !== appointment.work_date
                }
                onBook={onBook}
                onCreateTask={onCreateTask}
              />
            ))}
          </TableBody>
        </Table>
      </div>
    )
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        storeOpen(next)
      }}
      render={<section />}
      className="flex flex-col gap-2"
    >
      <CollapsibleTrigger
        render={
          <Button
            variant="ghost"
            className="group/trigger -ml-2 w-fit justify-start gap-2 font-semibold"
          />
        }
      >
        <ChevronRightIcon
          aria-hidden
          className="text-muted-foreground transition-transform group-data-[panel-open]/trigger:rotate-90"
        />
        <CalendarIcon aria-hidden className="text-muted-foreground" />
        {t("appointments.title")}
        {connected && events.data && !events.data.error && (
          <span className="text-muted-foreground text-sm font-normal">
            {t("appointments.summary", {
              count: appointments.length,
              open: unbooked,
            })}
          </span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent>{content}</CollapsibleContent>
    </Collapsible>
  )
}

function AppointmentRow({
  appointment,
  showDate,
  onBook,
  onCreateTask,
}: {
  appointment: AppointmentRead
  showDate: boolean
  onBook: (appointment: AppointmentRead) => void
  onCreateTask: (appointment: AppointmentRead) => void
}) {
  const { t } = useTranslation()
  const booked = appointment.entry_ids.length > 0
  const title = appointment.title || t("appointments.untitled")
  return (
    <TableRow className={booked ? "text-muted-foreground" : undefined}>
      <TableCell className="font-mono">
        {showDate && formatDate(appointment.work_date)}
      </TableCell>
      <TableCell className="font-mono">
        {appointmentTime(appointment)}
      </TableCell>
      <TableCell className="max-w-80">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{title}</span>
          {/* The task its series was booked on, which booking picks again. */}
          {!booked && appointment.suggested_task && (
            <Badge variant="outline" className="shrink-0">
              {appointment.suggested_task.key}
            </Badge>
          )}
        </span>
      </TableCell>
      <TableCell className="text-right font-mono">
        {formatDuration(appointment.minutes)}
      </TableCell>
      <TableCell>
        <div className="flex items-center justify-end gap-1">
          {booked ? (
            <span className="text-status-done inline-flex items-center gap-1 text-xs">
              <CheckIcon className="size-3.5" />
              {t("appointments.booked")}
            </span>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onBook(appointment)}
            >
              {t("appointments.book")}
            </Button>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("appointments.createTask")}
                  onClick={() => onCreateTask(appointment)}
                />
              }
            >
              <ListPlusIcon />
            </TooltipTrigger>
            <TooltipContent>{t("appointments.createTask")}</TooltipContent>
          </Tooltip>
        </div>
      </TableCell>
    </TableRow>
  )
}
