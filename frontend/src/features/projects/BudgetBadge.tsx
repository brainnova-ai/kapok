import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { usageLevel } from "@/features/time/usage"

/** Warns once a budget is 80 % used, and louder once it's exceeded. Nothing before. */
export function BudgetBadge({
  used,
  budget,
}: {
  used: number
  budget: number | null
}) {
  const { t } = useTranslation()
  if (budget === null) return null
  const level = usageLevel(used, budget)
  if (level === "ok") return null
  return level === "over" ? (
    <Badge variant="destructive">{t("projects.budget.over")}</Badge>
  ) : (
    <Badge variant="warning">{t("projects.budget.near")}</Badge>
  )
}
