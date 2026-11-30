import { useTranslation } from "react-i18next"

import { useMascot } from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"

/** The palette found nothing: says for what, with Fauli peeking up from the bottom. */
export function SearchNoResults({ query }: { query: string }) {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-1 px-6 pt-6 text-center text-sm text-balance"
    >
      <p className="text-heading font-medium">
        {t("mascot.empty.search.title", { query })}
      </p>
      <p className="text-muted-foreground">
        {showAmbient
          ? t("mascot.empty.search.descriptionFauli")
          : t("mascot.empty.search.description")}
      </p>
      {showAmbient ? (
        <Sloth
          pose="peek"
          alt="peekblink"
          scale={3}
          decorative
          className="mt-3"
        />
      ) : (
        <div className="h-6" />
      )}
    </div>
  )
}
