import { useEffect, useEffectEvent } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useGetCapacity } from "@/api/generated/capacity/capacity"
import {
  dayComplete,
  markShownToday,
  shownToday,
  stretchDue,
} from "@/features/mascot/moments"
import { useMascot } from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { today } from "@/lib/dates"
import { formatDuration } from "@/lib/format"
import { firstName } from "@/lib/names"

// Sonner sizes the icon slot for 16px icons.
const spriteIcon = { icon: "size-auto! mx-0! mr-1!" }

/** Once per day, when one timer has run two hours: Fauli suggests a stretch, with
 *  "5 Min Pause" (stops the timer) and "Weiter". Only when Fauli shows for successes. */
export function useStretchReminder(
  elapsedSeconds: number,
  stopTimer: () => unknown,
) {
  const { t } = useTranslation()
  const { showSuccess } = useMascot()
  const due = stretchDue(elapsedSeconds)
  // `stopTimer` is new on every render (each second while the timer runs).
  const stop = useEffectEvent(() => void stopTimer())

  useEffect(() => {
    if (!due || !showSuccess || shownToday("stretch")) return
    markShownToday("stretch")
    toast(t("mascot.timer.stretch"), {
      id: "mascot-stretch",
      duration: Number.POSITIVE_INFINITY,
      icon: <Sloth pose="cheer" scale={3} decorative />,
      classNames: spriteIcon,
      action: { label: t("mascot.timer.pause"), onClick: () => stop() },
      cancel: { label: t("mascot.timer.continue"), onClick: () => {} },
    })
  }, [due, showSuccess, t])
}

/** Opt-in "Feierabend" toast: once per day, when today's logged hours reach the day's
 *  target and no timer runs. Needs both the setting and Fauli for successes. */
export function useEndOfDayToast(timerRunning: boolean) {
  const { t } = useTranslation()
  const { showSuccess, endOfDayToast } = useMascot()
  const { me } = useIsAdmin()
  const enabled = endOfDayToast && showSuccess && me.data !== undefined
  const day = today()
  const capacity = useGetCapacity(
    { user_id: me.data?.id ?? "", date_from: day, date_to: day },
    { query: { enabled } },
  )
  const todays = capacity.data?.has_schedule
    ? capacity.data.days.find((entry) => entry.date === day)
    : undefined
  const done =
    todays !== undefined &&
    dayComplete({
      targetMinutes: todays.capacity_minutes,
      loggedMinutes: todays.logged_minutes,
      timerRunning,
    })
  const logged = todays?.logged_minutes ?? 0
  const name = me.data ? firstName(me.data.name) : ""

  useEffect(() => {
    if (!enabled || !done || shownToday("endOfDay")) return
    markShownToday("endOfDay")
    toast(t("mascot.endOfDay.title", { name }), {
      id: "mascot-end-of-day",
      description: t("mascot.endOfDay.logged", {
        duration: formatDuration(logged),
      }),
      icon: <Sloth pose="sleep" scale={3} decorative />,
      classNames: spriteIcon,
    })
  }, [enabled, done, logged, name, t])
}
