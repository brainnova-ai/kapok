import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"

/** Shown instead of the app when the backend couldn't say who is signed in (it is down
 *  or failing), so the pages don't all load into errors of their own. */
export function AppUnavailable({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <main className="bg-background flex min-h-svh items-center justify-center p-4">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t("app.unavailable")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onRetry}>
            {t("actions.retry")}
          </Button>
        </EmptyContent>
      </Empty>
    </main>
  )
}
