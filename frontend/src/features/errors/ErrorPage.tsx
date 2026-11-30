import type { ErrorComponentProps } from "@tanstack/react-router"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"

import { Page } from "@/components/Page"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { isChunkLoadError, reloadForNewBuild } from "@/lib/newBuild"

/** Shown when a page fails (instead of an empty window): a page's code from before a
 *  deploy reloads the app by itself, anything else offers to reload. */
export function ErrorPage({ error }: Pick<ErrorComponentProps, "error">) {
  const { t } = useTranslation()
  const newBuild = isChunkLoadError(error)

  useEffect(() => {
    // In the console (F12) for whoever looks into it.
    console.error(error)
    if (newBuild) reloadForNewBuild()
  }, [error, newBuild])

  return (
    <Page>
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>
            {newBuild ? t("app.error.newBuild") : t("app.error.title")}
          </EmptyTitle>
          <EmptyDescription>
            {newBuild
              ? t("app.error.newBuildDescription")
              : t("app.error.description")}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => window.location.reload()}>
            {t("app.error.reload")}
          </Button>
        </EmptyContent>
      </Empty>
    </Page>
  )
}
