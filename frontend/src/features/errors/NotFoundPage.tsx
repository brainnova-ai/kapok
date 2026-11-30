import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

import { Page } from "@/components/Page"
import { buttonVariants } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { fauliAnimations } from "@/features/mascot/animations"
import { HangingFauli } from "@/features/mascot/HangingFauli"
import { useMascot } from "@/features/mascot/preference"

/** A page that isn't there (broken link, deleted task): Fauli hangs out elsewhere.
 *  A `title` (e.g. "Diese Aufgabe gibt es nicht.") replaces the general text, `children`
 *  the way back. */
export function NotFoundPage({
  title,
  children,
}: {
  title?: React.ReactNode
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  return (
    <Page>
      <Empty className="border">
        <EmptyHeader>
          {showAmbient && (
            <EmptyMedia className="w-64">
              <HangingFauli
                alt="snooze"
                altAnimation={fauliAnimations.blink5s}
                scale={4}
              />
            </EmptyMedia>
          )}
          {title ? (
            <EmptyTitle>{title}</EmptyTitle>
          ) : (
            <>
              <EmptyTitle>{t("mascot.empty.notFound.title")}</EmptyTitle>
              <EmptyDescription>
                {t("mascot.empty.notFound.description")}
              </EmptyDescription>
            </>
          )}
        </EmptyHeader>
        <EmptyContent>
          {children ?? (
            <Link to="/my-work" className={buttonVariants()}>
              {t("mascot.empty.notFound.back")}
            </Link>
          )}
        </EmptyContent>
      </Empty>
    </Page>
  )
}
