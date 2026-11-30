import { useTranslation } from "react-i18next"

import { formatDate } from "@/lib/format"

import type { TodayReason } from "./today"

/** Why a task is planned on a day, as text: "Fällig am 20.11." and the like. */
export function useReasonText() {
  const { t } = useTranslation()
  return (reason: TodayReason) => {
    switch (reason.kind) {
      case "repeat":
        return t("todayPlan.reason.repeat")
      case "overdue":
        return t("todayPlan.reason.overdue", { date: formatDate(reason.due) })
      case "dueToday":
        return t("todayPlan.reason.dueToday")
      case "dueTomorrow":
        return t("todayPlan.reason.dueTomorrow")
      case "dueOn":
        return t("todayPlan.reason.dueOn", { date: formatDate(reason.due) })
    }
  }
}
