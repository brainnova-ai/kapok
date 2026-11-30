import { Link } from "@tanstack/react-router"
import { SquareIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { TimeEntryRead } from "@/api/generated/model"
import { Button } from "@/components/ui/button"
import { ProjectDot } from "@/features/projects/color"
import { formatElapsed } from "@/lib/format"

import { useElapsedSeconds, useTimer } from "./useTimeMutations"
import { useEndOfDayToast, useStretchReminder } from "./useTimerMoments"

/** The running timer in the top bar: see and stop it. Timers start on the task, from the
 *  command palette or with the shortcut "t"; a start button here was too easy to hit. */
export function HeaderTimer() {
  const { running } = useTimer()
  useEndOfDayToast(running !== null)

  return running ? <RunningTimer entry={running} /> : null
}

function RunningTimer({ entry }: { entry: TimeEntryRead }) {
  const { t } = useTranslation()
  const { stopTimer, isPending } = useTimer()
  const elapsed = useElapsedSeconds(entry.started_at)
  useStretchReminder(elapsed, stopTimer)

  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden
        className="bg-cta size-2 shrink-0 animate-pulse rounded-full"
      />
      <Link
        to="/tasks/$taskKey"
        params={{ taskKey: entry.task.key }}
        className="flex min-w-0 items-center gap-2 text-sm hover:underline"
      >
        <ProjectDot color={entry.project.color} />
        <span className="max-w-64 truncate">{entry.task.title}</span>
      </Link>
      <span
        className="font-mono text-sm tabular-nums"
        role="timer"
        aria-label={t("time.elapsed")}
      >
        {formatElapsed(elapsed)}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={isPending}
        onClick={() => void stopTimer()}
      >
        <SquareIcon data-icon="inline-start" />
        {t("time.stop")}
      </Button>
    </div>
  )
}
