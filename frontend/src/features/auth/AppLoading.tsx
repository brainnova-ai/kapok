import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { Spinner } from "@/components/ui/spinner"

const DELAY_MS = 1000

/** While the app asks who is signed in: nothing at first (it's usually quick), then a
 *  spinner, so a slow answer doesn't look like a blank page. */
export function AppLoading() {
  const { t } = useTranslation()
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [])

  if (!shown) return null
  return (
    <main className="bg-background flex min-h-svh items-center justify-center p-4">
      <Spinner
        className="text-muted-foreground size-6"
        aria-label={t("app.loading")}
      />
    </main>
  )
}
