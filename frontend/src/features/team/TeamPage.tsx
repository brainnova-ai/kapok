import { keepPreviousData } from "@tanstack/react-query"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { useTranslation } from "react-i18next"

import {
  useListAbsences,
  useListHolidays,
  useListTeamWorkSchedules,
} from "@/api/generated/capacity/capacity"
import type {
  AbsenceKind,
  AbsenceRead,
  UserRead,
  UserRef,
  WorkScheduleRead,
} from "@/api/generated/model"
import { useListUsers } from "@/api/generated/users/users"
import { Hint } from "@/components/Hint"
import { Page } from "@/components/Page"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useMascot } from "@/features/mascot/preference"
import { UserAvatar } from "@/features/tasks/Assignees"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { isoWeek, today, weekDays } from "@/lib/dates"
import {
  formatDate,
  formatDayMonth,
  formatDurationInput,
  formatMonthLong,
  formatWeekTotal,
  parseIsoDate,
} from "@/lib/format"
import { cn } from "@/lib/utils"
import { AbsenceFormDialog } from "./AbsenceFormDialog"
import { CellButton } from "./CellButton"
import {
  absencesOn,
  isWeekend,
  monthDays,
  partOn,
  shiftMonth,
  shiftWeek,
} from "./calendar"
import {
  kindStyles,
  useAbsenceKindLabels,
  useAbsenceLabel,
  WEEKDAY_SHORT,
} from "./labels"
import { ScheduleDialog } from "./ScheduleDialog"
import { scheduleOn } from "./schedule"
import { TeamWeek } from "./TeamWeek"
import { NextVacationChip, VacationFace, VacationTooltip } from "./VacationCard"
import { runPosition } from "./vacation"

export type TeamView = "month" | "week"

/** Who is out when (absences, holidays, weekends) and everyone's weekly hours: a month
 *  at a glance, or a week in detail. */
export function TeamPage({
  day,
  view,
  onChange,
}: {
  /** Any day of the month or week shown (an API day). */
  day: string
  view: TeamView
  /** `day: undefined` goes back to today. */
  onChange: (next: { day: string | undefined; view: TeamView }) => void
}) {
  const { t } = useTranslation()
  const { isAdmin, me } = useIsAdmin()
  const users = useListUsers()
  const days = view === "week" ? weekDays(day) : monthDays(day)
  const [first = "", last = ""] = [days[0], days.at(-1)]
  // Keeps the shown month or week while the next loads, instead of a skeleton.
  const absences = useListAbsences(
    { date_from: first, date_to: last },
    { query: { placeholderData: keepPreviousData } },
  )
  const holidays = useListHolidays(
    { date_from: first, date_to: last },
    { query: { placeholderData: keepPreviousData } },
  )
  // Everyone's weekly hours in one request, for the table below the calendar.
  const schedules = useListTeamWorkSchedules()
  const [dialog, setDialog] = useState<{
    open: boolean
    absence?: AbsenceRead
    day?: string
    /** A new absence from a person's row is for that person. */
    userId?: string
  }>({ open: false })
  const [scheduleOf, setScheduleOf] = useState<UserRef | null>(null)

  const canEdit = (userId: string) => isAdmin || userId === me.data?.id
  const holidayNames = new Map(
    (holidays.data ?? []).map((holiday) => [holiday.date, holiday.name]),
  )
  const openAbsence = (
    absence: AbsenceRead | undefined,
    on: string,
    userId: string,
  ) => setDialog({ open: true, absence, day: on, userId })
  const shift = (offset: number) =>
    view === "week" ? shiftWeek(day, offset) : shiftMonth(day, offset)

  return (
    <Page>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {t("team.title")}
          </h1>
          <p className="text-muted-foreground text-sm">{t("team.subtitle")}</p>
        </div>
        <Button variant="cta" onClick={() => setDialog({ open: true })}>
          <PlusIcon data-icon="inline-start" />
          {t("absences.add")}
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={
              view === "week" ? t("team.previousWeek") : t("team.previousMonth")
            }
            onClick={() => onChange({ day: shift(-1), view })}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={
              view === "week" ? t("team.nextWeek") : t("team.nextMonth")
            }
            onClick={() => onChange({ day: shift(1), view })}
          >
            <ChevronRightIcon />
          </Button>
        </div>
        <span className="text-sm font-semibold">
          {view === "week"
            ? t("team.weekLabel", {
                number: isoWeek(first),
                from: formatDayMonth(first),
                to: formatDate(last),
              })
            : formatMonthLong(first)}
        </span>
        {!days.includes(today()) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange({ day: undefined, view })}
          >
            {view === "week" ? t("team.thisWeek") : t("team.thisMonth")}
          </Button>
        )}
        <NextVacationChip />
        <ToggleGroup
          variant="outline"
          size="sm"
          className="ml-auto"
          aria-label={t("team.view")}
          value={[view]}
          onValueChange={(value) => {
            const next = value[0]
            if (next === "month" || next === "week")
              onChange({ day, view: next })
          }}
        >
          <ToggleGroupItem value="month">{t("team.month")}</ToggleGroupItem>
          <ToggleGroupItem value="week">{t("team.week.label")}</ToggleGroupItem>
        </ToggleGroup>
      </div>

      {users.isPending || absences.data === undefined ? (
        <Skeleton className="h-48 w-full" />
      ) : view === "week" ? (
        <TeamWeek
          days={days}
          users={users.data ?? []}
          absences={absences.data ?? []}
          holidayNames={holidayNames}
          canEdit={canEdit}
          onOpen={openAbsence}
        />
      ) : (
        <div className="overflow-x-auto border-y">
          <Table className="table-fixed">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-40 pl-4">{t("team.person")}</TableHead>
                {days.map((date) => (
                  <TableHead
                    key={date}
                    className={cn(
                      "w-7 px-0 text-center font-mono text-[10px] leading-tight",
                      date === today() && "text-cta",
                    )}
                  >
                    {parseIsoDate(date).getDate()}
                    <br />
                    {WEEKDAY_SHORT[(parseIsoDate(date).getDay() + 6) % 7]}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(users.data ?? []).map((user) => (
                <TableRow key={user.id} className="hover:bg-transparent">
                  <TableCell className="truncate pl-4">
                    <span className="flex items-center gap-2">
                      <UserAvatar user={user} className="size-5" />
                      <span className="truncate">{user.name}</span>
                    </span>
                  </TableCell>
                  {days.map((date) => (
                    <DayCell
                      key={date}
                      day={date}
                      firstShown={first}
                      holiday={holidayNames.get(date)}
                      absences={absencesOn(absences.data ?? [], user.id, date)}
                      editable={canEdit(user.id)}
                      onOpen={(absence) => openAbsence(absence, date, user.id)}
                    />
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Legend />

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">{t("schedule.heading")}</h2>
        <div className="border-y">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t("team.person")}</TableHead>
                {WEEKDAY_SHORT.map((weekday) => (
                  <TableHead key={weekday} className="w-14 text-right">
                    {weekday}
                  </TableHead>
                ))}
                <TableHead className="w-24 text-right">
                  {t("schedule.week")}
                </TableHead>
                <TableHead className="w-32">{t("schedule.since")}</TableHead>
                <TableHead className="w-12 pr-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(users.data ?? []).map((user) => (
                <ScheduleRow
                  key={user.id}
                  user={user}
                  versions={(schedules.data ?? []).filter(
                    (schedule) => schedule.user.id === user.id,
                  )}
                  editable={canEdit(user.id)}
                  onEdit={() => setScheduleOf(user)}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <AbsenceFormDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}
        absence={dialog.absence}
        day={dialog.day}
        userId={dialog.userId}
      />
      {scheduleOf && (
        <ScheduleDialog
          open
          onOpenChange={(open) => {
            if (!open) setScheduleOf(null)
          }}
          user={scheduleOf}
          canEdit={canEdit(scheduleOf.id)}
        />
      )}
    </Page>
  )
}

/** One person's day in the month. A whole-day absence fills the cell's height, one for
 *  part of the day half of it; several share the width. With several, hovering or
 *  clicking opens a menu to pick one. */
function DayCell({
  day,
  firstShown,
  holiday,
  absences,
  editable,
  onOpen,
}: {
  day: string
  /** The first day of the month shown, where a vacation's run of cells starts too. */
  firstShown: string
  holiday?: string
  absences: AbsenceRead[]
  editable: boolean
  onOpen: (absence?: AbsenceRead) => void
}) {
  const { showAmbient } = useMascot()
  let content: ReactNode
  if (absences.length > 1) {
    content = (
      <AbsenceMenu
        day={day}
        holiday={holiday}
        absences={absences}
        editable={editable}
        onOpen={onOpen}
      />
    )
  } else if (absences[0]) {
    const absence = absences[0]
    // With Fauli, a vacation is one continuous run of cells with his face at its start.
    const run =
      showAmbient && absence.kind === "vacation"
        ? runPosition(absence, day, firstShown)
        : undefined
    content = (
      <span
        className={cn(
          "absolute flex items-end",
          run
            ? cn(
                "inset-y-0.5",
                run.joinsPrevious ? "left-0" : "left-0.5",
                run.joinsNext ? "right-0" : "right-0.5",
              )
            : "inset-0.5",
        )}
      >
        <Stripe
          absence={absence}
          day={day}
          run={run}
          holiday={holiday}
          editable={editable}
          onOpen={() => onOpen(absence)}
        />
      </span>
    )
  } else {
    const add = editable && (
      <CellButton
        className="hover:bg-accent dark:hover:bg-accent absolute inset-0 hover:brightness-100"
        aria-label={`${formatDate(day)}${holiday ? `, ${holiday}` : ""}`}
        onClick={() => onOpen()}
      />
    )
    content = holiday ? (
      <Tooltip>
        <TooltipTrigger
          render={<span className="absolute inset-0 block" />}
          aria-label={editable ? undefined : holiday}
        >
          {add}
        </TooltipTrigger>
        <TooltipContent>{holiday}</TooltipContent>
      </Tooltip>
    ) : (
      add
    )
  }

  return (
    <TableCell
      className={cn(
        "relative h-8 p-0",
        (isWeekend(day) || holiday !== undefined) && "bg-muted",
      )}
    >
      {content}
    </TableCell>
  )
}

/** The look of one absence in a cell: its tint and icon, full or half height. */
function stripeClass(absence: AbsenceRead, day: string): string {
  return cn(
    "flex min-w-0 flex-1 items-center justify-center overflow-hidden rounded-sm",
    partOn(absence, day) ? "h-1/2" : "h-full",
    kindStyles[absence.kind].tint,
  )
}

function Stripe({
  absence,
  day,
  run,
  holiday,
  editable,
  onOpen,
}: {
  absence: AbsenceRead
  day: string
  /** Set for a vacation shown with Fauli (`runPosition`). */
  run?: ReturnType<typeof runPosition>
  holiday?: string
  editable: boolean
  onOpen: () => void
}) {
  const absenceLabel = useAbsenceLabel()
  const Icon = kindStyles[absence.kind].icon
  const label = `${absenceLabel(absence, day)}${holiday ? ` (${holiday})` : ""}`
  const className = cn(
    stripeClass(absence, day),
    run?.joinsPrevious && "rounded-l-none",
    run?.joinsNext && "rounded-r-none",
    // Vacations that are over fade back.
    run && day < today() && "opacity-60",
  )
  const trigger = editable ? (
    <CellButton
      className={className}
      aria-label={`${formatDate(day)}, ${label}`}
      onClick={onOpen}
    />
  ) : (
    <span role="img" className={className} aria-label={label} />
  )
  if (run) {
    return (
      <VacationTooltip absence={absence} trigger={trigger}>
        {run.start && !partOn(absence, day) ? (
          <VacationFace />
        ) : (
          !run.joinsPrevious && <Icon className="size-3 shrink-0" />
        )}
      </VacationTooltip>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger render={trigger}>
        <Icon className="size-3 shrink-0" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** A day with several absences: all of them side by side, and a menu to pick one. */
function AbsenceMenu({
  day,
  holiday,
  absences,
  editable,
  onOpen,
}: {
  day: string
  holiday?: string
  absences: AbsenceRead[]
  editable: boolean
  onOpen: (absence?: AbsenceRead) => void
}) {
  const { t } = useTranslation()
  const absenceLabel = useAbsenceLabel()
  const labels = absences.map((absence) => absenceLabel(absence, day))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        openOnHover
        delay={150}
        render={
          <CellButton
            className="absolute inset-0.5 items-end gap-px"
            aria-label={`${formatDate(day)}: ${labels.join(", ")}`}
          />
        }
      >
        {absences.map((absence) => {
          const Icon = kindStyles[absence.kind].icon
          return (
            <span key={absence.id} className={stripeClass(absence, day)}>
              <Icon className="size-2.5 shrink-0" />
            </span>
          )
        })}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-48">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            {formatDate(day)}
            {holiday ? ` · ${holiday}` : ""}
          </DropdownMenuLabel>
          {absences.map((absence, index) => {
            const Icon = kindStyles[absence.kind].icon
            return (
              <DropdownMenuItem
                key={absence.id}
                disabled={!editable}
                onClick={() => onOpen(absence)}
              >
                <Icon />
                {labels[index]}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
        {editable && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onOpen()}>
              <PlusIcon />
              {t("absences.add")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Legend() {
  const { t } = useTranslation()
  const kindLabels = useAbsenceKindLabels()
  const { showAmbient } = useMascot()
  return (
    <ul className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      {(Object.keys(kindStyles) as AbsenceKind[]).map((kind) => {
        const style = kindStyles[kind]
        // Fauli only ever stands for vacation, never for sick days or other absences.
        if (showAmbient && kind === "vacation")
          return (
            <li key={kind} className="flex items-center gap-1.5">
              <span className={cn("flex rounded-sm p-0.5", style.tint)}>
                <VacationFace />
              </span>
              {kindLabels[kind]}
            </li>
          )
        return (
          <li key={kind} className="flex items-center gap-1.5">
            <span
              className={cn(
                "flex size-4 items-center justify-center rounded-sm",
                style.tint,
              )}
            >
              <style.icon className="size-3" />
            </span>
            {kindLabels[kind]}
          </li>
        )
      })}
      <li className="flex items-center gap-1.5">
        <span className="bg-muted size-4 rounded-sm border" />
        {t("team.dayOff")}
      </li>
    </ul>
  )
}

function ScheduleRow({
  user,
  versions,
  editable,
  onEdit,
}: {
  user: UserRead
  /** This person's versions (from the team request). */
  versions: WorkScheduleRead[]
  editable: boolean
  onEdit: () => void
}) {
  const { t } = useTranslation()
  const current = scheduleOn(versions, today())

  return (
    <TableRow>
      <TableCell className="pl-4">
        <span className="flex items-center gap-2">
          <UserAvatar user={user} className="size-5" />
          {user.name}
        </span>
      </TableCell>
      {current ? (
        <>
          {current.weekday_minutes.map((minutes, day) => (
            <TableCell
              key={WEEKDAY_SHORT[day]}
              className={cn(
                "text-right font-mono text-xs",
                minutes === 0 && "text-muted-foreground",
              )}
            >
              {minutes ? formatDurationInput(minutes) : "–"}
            </TableCell>
          ))}
          <TableCell className="text-right font-mono text-xs font-medium">
            {formatWeekTotal(current.weekday_minutes)}
          </TableCell>
          <TableCell className="text-muted-foreground text-xs">
            {formatDate(current.valid_from)}
          </TableCell>
        </>
      ) : (
        <TableCell colSpan={9} className="text-muted-foreground text-xs">
          {t("schedule.notSet")}
        </TableCell>
      )}
      <TableCell className="pr-4 text-right">
        {editable && (
          <Hint label={t("schedule.edit", { name: user.name })}>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("schedule.edit", { name: user.name })}
              onClick={onEdit}
            >
              <PencilIcon />
            </Button>
          </Hint>
        )}
      </TableCell>
    </TableRow>
  )
}
