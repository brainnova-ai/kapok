import { useTranslation } from "react-i18next"

import { TaskStatus } from "@/api/generated/model"
import { fauliAnimations, fauliMotion } from "@/features/mascot/animations"
import { useMascot } from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"

/** An empty board column: a short note, and Fauli climbing up from the bottom edge in
 *  `withFauli` (the board passes it to one column only). */
export function BoardColumnEmpty({
  status,
  withFauli,
}: {
  status: TaskStatus
  withFauli: boolean
}) {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  const fauli = withFauli && showAmbient
  return (
    <>
      <p className="text-muted-foreground px-2 pt-4 text-center text-sm text-balance">
        {status === TaskStatus.closed
          ? t("mascot.empty.column.closed")
          : t("mascot.empty.column.other")}
        {fauli && <> {t("mascot.empty.column.fauli")}</>}
      </p>
      {fauli && (
        // At the column's bottom edge (out of its padding), which hides him below.
        <div className="-mx-2 mt-auto -mb-2 flex justify-center overflow-hidden pt-4">
          <div
            className={fauliMotion}
            style={{ animation: fauliAnimations.rise }}
          >
            <Sloth pose="peek" alt="peekblink" scale={4} decorative />
          </div>
        </div>
      )}
    </>
  )
}
