import type { TFunction } from "i18next"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const OK = "calendar"
const ERROR = "calendar_error"

/** The text for how connecting the calendar went, from the address Google's round trip
 *  ended on (`?calendar=connected`, `?calendar_error=<code>`); null if it's not there. */
export function calendarResult(
  t: TFunction,
  search: string,
): { ok: boolean; text: string } | null {
  const params = new URLSearchParams(search)
  if (params.get(OK) === "connected")
    return { ok: true, text: t("calendar.toast.connected") }
  // Every branch calls t() with a literal key, so i18next-cli sees them all.
  switch (params.get(ERROR)) {
    case null:
      return null
    case "calendar_cancelled":
      return { ok: false, text: t("calendar.errors.cancelled") }
    case "calendar_wrong_account":
      return { ok: false, text: t("calendar.errors.wrongAccount") }
    case "calendar_unavailable":
      return { ok: false, text: t("calendar.unavailable") }
    default:
      return { ok: false, text: t("calendar.errors.failed") }
  }
}

/** Says once how connecting the calendar went, then takes it out of the address. */
export function useCalendarResult() {
  const { t } = useTranslation()
  useEffect(() => {
    const result = calendarResult(t, window.location.search)
    if (!result) return
    if (result.ok) toast.success(result.text)
    else toast.error(result.text)
    const url = new URL(window.location.href)
    url.searchParams.delete(OK)
    url.searchParams.delete(ERROR)
    window.history.replaceState(window.history.state, "", url)
  }, [t])
}
