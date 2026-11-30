import { keepPreviousData } from "@tanstack/react-query"
import {
  CalendarOffIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { useListAbsences } from "@/api/generated/capacity/capacity"
import type {
  AbsenceRead,
  AppointmentRead,
  TimeEntryRead,
} from "@/api/generated/model"
import { useListTimeEntries } from "@/api/generated/time-entries/time-entries"
import { useListUsers } from "@/api/generated/users/users"
import { Page } from "@/components/Page"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { CalendarAppointments } from "@/features/calendar/CalendarAppointments"
import { TaskFromAppointmentDialog } from "@/features/calendar/TaskFromAppointmentDialog"
import { AbsenceFormDialog } from "@/features/team/AbsenceFormDialog"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { addDays, isoWeek, today, weekDays } from "@/lib/dates"
import {
  formatDate,
  formatDayMonth,
  parseIsoDate,
  toIsoDate,
} from "@/lib/format"

import {
  CapacityDays,
  CapacityTotals,
  useWeekCapacity,
  WeekCompleteNote,
} from "./CapacitySummary"
import { TeamTimesheet } from "./TeamTimesheet"
import { TimeEntryFormDialog } from "./TimeEntryFormDialog"
import { TimeEntryTable } from "./TimeEntryTable"
import { TimesheetChart } from "./TimesheetChart"
import { buildTimesheet, type TimesheetSearch } from "./timesheet"

/** One person's week: hours per day by project, gaps visible at a glance, entries below. */
export function TimesheetPage({
  search,
  onSearchChange,
}: {
  search: TimesheetSearch
  onSearchChange: (search: TimesheetSearch) => void
}) {
  const { t } = useTranslation()
  const { me, isAdmin } = useIsAdmin()
  const users = useListUsers()
  const userId = search.user ?? me.data?.id
  const teamView = search.view === "team"
  const days = weekDays(search.week ?? today())
  const [first = "", last = ""] = [days[0], days[6]]
  const entries = useListTimeEntries(
    userId ? { user_id: [userId], date_from: first, date_to: last } : {},
    // Keeps the current week on screen while another week or person loads.
    {
      query: {
        enabled: userId !== undefined && !teamView,
        placeholderData: keepPreviousData,
      },
    },
  )
  const [dialog, setDialog] = useState<{
    open: boolean
    entry?: TimeEntryRead
    workDate?: string
    appointment?: AppointmentRead
  }>({ open: false })
  // An appointment of your calendar on its way to becoming a task.
  const [taskFrom, setTaskFrom] = useState<AppointmentRead>()
  // The shown person's absences in the week, under their days in the chart.
  const absences = useListAbsences(
    { date_from: first, date_to: last, user_id: userId ? [userId] : [] },
    {
      query: {
        enabled: userId !== undefined && !teamView,
        placeholderData: keepPreviousData,
      },
    },
  )
  // An absence of the shown person: entered here (on a day, or with the button above)
  // or opened from its day.
  const [absenceDialog, setAbsenceDialog] = useState<{
    open: boolean
    absence?: AbsenceRead
    day?: string
  }>({ open: false })

  const capacity = useWeekCapacity(teamView ? undefined : userId, days)
  const isMe = userId === me.data?.id
  const canLogHere = isMe || isAdmin
  const sheet = buildTimesheet(entries.data ?? [], days)
  const thisWeek = weekDays(today())[0]

  function goToWeek(offsetDays: number) {
    const target = toIsoDate(addDays(parseIsoDate(first), offsetDays))
    onSearchChange({
      ...search,
      week: target === thisWeek ? undefined : target,
    })
  }

  const userItems = (users.data ?? []).map((user) => ({
    value: user.id,
    label: user.name,
  }))
  // The whole team is the dropdown's first entry (no user id is "team").
  const items = [{ value: "team", label: t("timesheet.team") }, ...userItems]

  return (
    <Page>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {t("timesheet.title")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t("timesheet.subtitle")}
          </p>
        </div>
        {canLogHere && (
          <div className="flex flex-wrap gap-2">
            {/* Vacation and the like, where the week shows them (also on Team → Kalender). */}
            {!teamView && (
              <Button
                variant="outline"
                onClick={() => setAbsenceDialog({ open: true })}
              >
                <CalendarOffIcon data-icon="inline-start" />
                {t("absences.add")}
              </Button>
            )}
            <Button variant="cta" onClick={() => setDialog({ open: true })}>
              <PlusIcon data-icon="inline-start" />
              {t("time.logTime")}
            </Button>
          </div>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          items={items}
          value={teamView ? "team" : (userId ?? null)}
          onValueChange={(value) => {
            if (value === null) return
            onSearchChange(
              value === "team"
                ? { ...search, user: undefined, view: "team" }
                : {
                    ...search,
                    user: value === me.data?.id ? undefined : value,
                    view: undefined,
                  },
            )
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-48"
            aria-label={t("timesheet.person")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="team">{t("timesheet.team")}</SelectItem>
            <SelectSeparator />
            {userItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("timesheet.previousWeek")}
            onClick={() => goToWeek(-7)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("timesheet.nextWeek")}
            onClick={() => goToWeek(7)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
        <span className="text-sm font-semibold">
          {t("timesheet.week", { number: isoWeek(first) })}
        </span>
        <span className="text-muted-foreground font-mono text-sm">
          {formatDayMonth(first)}–{formatDate(last)}
        </span>
        {first !== thisWeek && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onSearchChange({ ...search, week: undefined })}
          >
            {t("timesheet.thisWeek")}
          </Button>
        )}
        {userId && !teamView && <CapacityTotals userId={userId} days={days} />}
      </div>

      {teamView ? (
        <TeamTimesheet days={days} />
      ) : entries.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : entries.isError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("time.loadError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => void entries.refetch()}>
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <TimesheetChart
            days={days}
            sheet={sheet}
            capacityDays={capacity.data?.days}
            hasSchedule={capacity.data?.has_schedule}
            onLogDay={
              canLogHere
                ? (day) => setDialog({ open: true, workDate: day })
                : undefined
            }
            absences={absences.data}
            onAbsence={
              canLogHere
                ? (day, absence) =>
                    setAbsenceDialog({ open: true, absence, day })
                : undefined
            }
          />
          {userId && <CapacityDays userId={userId} days={days} isMe={isMe} />}
          {userId && isMe && <WeekCompleteNote userId={userId} days={days} />}
          {/* Your own appointments only: it's your calendar. */}
          {isMe && (
            <CalendarAppointments
              first={first}
              last={last}
              onBook={(appointment) => setDialog({ open: true, appointment })}
              onCreateTask={setTaskFrom}
            />
          )}

          {entries.data.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-base font-semibold">
                {t("timesheet.entries")}
              </h2>
              <div className="border-y">
                <TimeEntryTable
                  entries={entries.data}
                  showUser={false}
                  onEdit={(entry) => setDialog({ open: true, entry })}
                />
              </div>
            </section>
          )}
        </>
      )}

      <TimeEntryFormDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}
        entry={dialog.entry}
        workDate={dialog.workDate}
        appointment={dialog.appointment}
        userId={isMe ? undefined : userId}
        // Away instead: the absence dialog on the same day.
        onAbsence={() => {
          setDialog((current) => ({ ...current, open: false }))
          setAbsenceDialog({ open: true, day: dialog.workDate })
        }}
      />
      <TaskFromAppointmentDialog
        appointment={taskFrom}
        onOpenChange={(open) => {
          if (!open) setTaskFrom(undefined)
        }}
      />
      <AbsenceFormDialog
        open={absenceDialog.open}
        onOpenChange={(open) =>
          setAbsenceDialog((current) => ({ ...current, open }))
        }
        absence={absenceDialog.absence}
        // A new one starts on the clicked day, else in the shown week (today when
        // it's this week).
        day={absenceDialog.day ?? (days.includes(today()) ? today() : first)}
        userId={isMe ? undefined : userId}
      />
    </Page>
  )
}
