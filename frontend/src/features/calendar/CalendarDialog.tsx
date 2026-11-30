import { useQueryClient } from "@tanstack/react-query"
import { CalendarCheckIcon, TriangleAlertIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  getGetCalendarConnectionQueryKey,
  useDisconnectCalendar,
  useGetCalendarConnection,
} from "@/api/generated/calendar/calendar"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"

/** Where "Verbinden" sends the browser: Google's consent, then back to this page. */
export function connectHref(location: Pick<Location, "pathname" | "search">) {
  const next = `${location.pathname}${location.search}`
  return `/api/calendar/connect?next=${encodeURIComponent(next)}`
}

/** Your Google Calendar connection ("Google Kalender" in the user menu): connect it so
 *  your absences show there as "Abwesend", or disconnect it. */
export function CalendarDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const connection = useGetCalendarConnection({ query: { enabled: open } })
  const disconnect = useDisconnectCalendar()
  const data = connection.data

  async function leave() {
    try {
      await disconnect.mutateAsync()
      void queryClient.invalidateQueries({
        queryKey: getGetCalendarConnectionQueryKey(),
      })
      toast.success(t("calendar.toast.disconnected"))
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const connect = (
    <a href={connectHref(window.location)} className={buttonVariants()}>
      {data?.connected ? t("calendar.reconnect") : t("calendar.connect")}
    </a>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("calendar.title")}</DialogTitle>
          <DialogDescription>{t("calendar.description")}</DialogDescription>
        </DialogHeader>
        {data === undefined ? (
          <Skeleton className="h-16" />
        ) : !data.available ? (
          <p className="text-muted-foreground text-sm">
            {t("calendar.unavailable")}
          </p>
        ) : data.connected ? (
          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2 text-sm">
              <CalendarCheckIcon className="text-status-done size-4" />
              {t("calendar.connectedAs", { email: data.google_email ?? "" })}
            </p>
            {data.error && (
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>
                  {data.error === "calendar_reconnect"
                    ? t("calendar.errors.reconnect")
                    : t("calendar.errors.syncFailed")}
                </AlertTitle>
                <AlertDescription>{t("calendar.errors.hint")}</AlertDescription>
              </Alert>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t("calendar.notConnected")}
          </p>
        )}
        {data?.available && (
          <DialogFooter>
            {data.connected && (
              <Button
                variant="outline"
                disabled={disconnect.isPending}
                onClick={() => void leave()}
              >
                {t("calendar.disconnect")}
              </Button>
            )}
            {(!data.connected || data.error) && connect}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
