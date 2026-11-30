import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { HangingFauli } from "@/features/mascot/HangingFauli"
import { useMascot } from "@/features/mascot/preference"
import { TimeEntryFormDialog } from "@/features/time/TimeEntryFormDialog"
import { cn } from "@/lib/utils"

/** My work with nothing open assigned: Fauli snoozes on a branch. Only for the default
 *  "open" list; when a filter hides everything, the page says so instead. */
export function MyWorkEmpty({ onShowDone }: { onShowDone: () => void }) {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  const [logging, setLogging] = useState(false)

  return (
    <section className="flex flex-col items-center gap-3 border-t pb-10 text-center">
      {showAmbient && (
        <HangingFauli pose="snooze" scale={6} snoring className="mt-8 mb-4" />
      )}
      <h3
        className={cn(
          "text-heading text-2xl tracking-tight",
          !showAmbient && "mt-10",
        )}
      >
        <span className="font-semibold">{t("mascot.empty.myWork.done")}</span>{" "}
        <span className="font-light">{t("mascot.empty.myWork.hangOut")}</span>
      </h3>
      <p className="text-muted-foreground max-w-md text-sm text-balance">
        {showAmbient
          ? t("mascot.empty.myWork.descriptionFauli")
          : t("mascot.empty.myWork.description")}
      </p>
      <div className="mt-2 flex gap-2">
        <Button variant="outline" onClick={onShowDone}>
          {t("mascot.empty.myWork.showDone")}
        </Button>
        <Button onClick={() => setLogging(true)}>
          {t("mascot.empty.myWork.logTime")}
        </Button>
      </div>
      <TimeEntryFormDialog open={logging} onOpenChange={setLogging} />
    </section>
  )
}
