import { Link } from "@tanstack/react-router"
import { ListChecksIcon, StarIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { buttonVariants } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { useMascot } from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"

/** No favorites yet: Fauli sits with a star and points to where stars come from. */
export function FavoritesEmpty() {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  return (
    <Empty className="border">
      <EmptyHeader>
        {showAmbient ? (
          <EmptyMedia className="bg-muted relative size-28 rounded-full">
            <Sloth pose="sit" alt="blink" scale={4} decorative />
            <StarIcon
              aria-hidden="true"
              className="fill-fauli-accent text-fauli-outline absolute top-2 right-1 size-6"
              strokeWidth={1.5}
            />
          </EmptyMedia>
        ) : (
          <EmptyMedia variant="icon">
            <StarIcon />
          </EmptyMedia>
        )}
        <EmptyTitle>{t("views.empty.title")}</EmptyTitle>
        <EmptyDescription>
          {showAmbient
            ? t("mascot.empty.favorites.descriptionFauli")
            : t("views.empty.description")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link to="/my-work" className={buttonVariants({ variant: "outline" })}>
          <ListChecksIcon />
          {t("mascot.empty.favorites.toMyWork")}
        </Link>
      </EmptyContent>
    </Empty>
  )
}
