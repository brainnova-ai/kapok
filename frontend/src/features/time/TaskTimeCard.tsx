import { LockIcon, PlayIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import type { TaskRead, TimeEntryRead } from "@/api/generated/model"
import { useListTimeEntries } from "@/api/generated/time-entries/time-entries"
import { Hint } from "@/components/Hint"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { UserAvatar } from "@/features/tasks/Assignees"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { formatDate, formatDuration, formatElapsed } from "@/lib/format"

import { TimeEntryFormDialog } from "./TimeEntryFormDialog"
import { TimeEntryTable } from "./TimeEntryTable"
import { useElapsedSeconds, useTimer } from "./useTimeMutations"

/** How many of the latest entries the card lists; the rest open in a sheet. */
const RECENT = 5

/** Time on one task, sized for the side column: start/stop the timer, log time
 *  by hand, see the latest entries (all of them in a sheet). */
export function TaskTimeCard({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const entries = useListTimeEntries({ task_id: task.id })
  const { me, isAdmin } = useIsAdmin()
  const { running, startTimer, stopTimer, isPending } = useTimer()
  const runningHere = running?.task.id === task.id
  const elapsed = useElapsedSeconds(runningHere ? running.started_at : null)
  const [showAll, setShowAll] = useState(false)
  const [dialog, setDialog] = useState<{
    open: boolean
    entry?: TimeEntryRead
  }>({ open: false })

  const all = entries.data ?? []
  const total = all.reduce(
    (sum, entry) => sum + (entry.duration_minutes ?? 0),
    0,
  )
  // Invoiced (locked) entries can't change; the card and the table show a lock for them.
  const canEdit = (entry: TimeEntryRead) =>
    !entry.locked &&
    !entry.running &&
    me.data !== undefined &&
    (entry.user.id === me.data.id || isAdmin)
  const edit = (entry: TimeEntryRead) => setDialog({ open: true, entry })

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          {t("time.section")}
          {total > 0 && (
            <span className="text-muted-foreground ml-2 font-mono text-xs font-normal">
              {formatDuration(total)}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex gap-2">
          {/* Logging time is the everyday way; the timer is rarely used, so it stays quiet. */}
          <Button
            variant="cta"
            size="sm"
            className="flex-1"
            onClick={() => setDialog({ open: true })}
          >
            <PlusIcon data-icon="inline-start" />
            {t("time.logTime")}
          </Button>
          {runningHere ? (
            <Button
              size="sm"
              variant="outline"
              className="flex-1"
              disabled={isPending}
              onClick={() => void stopTimer()}
            >
              <span
                aria-hidden
                className="bg-cta size-2 shrink-0 animate-pulse rounded-full"
              />
              {t("time.stop")}
              <span className="font-mono tabular-nums">
                {formatElapsed(elapsed)}
              </span>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="flex-1"
              disabled={isPending}
              onClick={() => void startTimer(task.id)}
            >
              <PlayIcon data-icon="inline-start" />
              {t("time.start")}
            </Button>
          )}
        </div>

        {entries.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : all.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            {t("time.noEntriesOnTask")}
          </p>
        ) : (
          <ul className="-mx-1.5 flex flex-col">
            {all.slice(0, RECENT).map((entry) => (
              <li key={entry.id}>
                <RecentEntry
                  entry={entry}
                  onEdit={canEdit(entry) ? () => edit(entry) : undefined}
                />
              </li>
            ))}
          </ul>
        )}

        {all.length > RECENT && (
          <Button
            variant="ghost"
            size="sm"
            className="-mx-1.5 justify-start"
            onClick={() => setShowAll(true)}
          >
            {t("time.showAll", { total: all.length })}
          </Button>
        )}
      </CardContent>

      <Sheet open={showAll} onOpenChange={setShowAll}>
        <SheetContent className="data-[side=right]:sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>
              {t("time.allEntriesTitle", { key: task.key })}
            </SheetTitle>
          </SheetHeader>
          <div className="overflow-y-auto px-4 pb-4">
            <TimeEntryTable entries={all} showTask={false} onEdit={edit} />
          </div>
        </SheetContent>
      </Sheet>

      <TimeEntryFormDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}
        entry={dialog.entry}
        task={task}
      />
    </Card>
  )
}

/** One entry as a single line; clicking it edits it, if you may. */
function RecentEntry({
  entry,
  onEdit,
}: {
  entry: TimeEntryRead
  onEdit?: () => void
}) {
  const { t } = useTranslation()

  const row = (
    <Hint label={entry.locked ? undefined : entry.note || undefined}>
      <button
        type="button"
        disabled={!onEdit}
        onClick={onEdit}
        className="hover:bg-muted flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs disabled:pointer-events-none"
      >
        <UserAvatar user={entry.user} className="size-5" />
        <span className="text-muted-foreground font-mono">
          {formatDate(entry.work_date)}
        </span>
        <span className="text-muted-foreground min-w-0 flex-1 truncate">
          {entry.note}
        </span>
        {entry.locked && (
          <span
            role="img"
            aria-label={t("billing.entryLocked")}
            className="text-muted-foreground inline-flex"
          >
            <LockIcon className="size-3.5" />
          </span>
        )}
        {entry.running ? (
          <Badge className="bg-cta/20 text-heading">{t("time.running")}</Badge>
        ) : (
          <span className="font-mono">
            {formatDuration(entry.duration_minutes ?? 0)}
          </span>
        )}
      </button>
    </Hint>
  )
  if (!entry.locked) return row
  // An invoiced entry can't be opened; say why. A disabled button ignores the pointer,
  // so the wrapper gets the hover.
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="flex" />}>{row}</TooltipTrigger>
      <TooltipContent>{t("billing.entryLocked")}</TooltipContent>
    </Tooltip>
  )
}
