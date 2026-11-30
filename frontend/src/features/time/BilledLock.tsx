import { LockIcon } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { useFindBilledPeriodForTask } from "@/api/generated/billing/billing"
import type { BilledPeriodRead } from "@/api/generated/model"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { formatDate, formatMonthYear } from "@/lib/format"

/** The lock on the task's customer's month of `workDate`, if any: forms show it before
 *  saving instead of failing on submit. Undefined while unknown (no task or date yet). */
export function useBilledLock(
  taskId: string | undefined,
  workDate: string,
): BilledPeriodRead | null | undefined {
  const enabled = Boolean(taskId) && workDate !== ""
  const lock = useFindBilledPeriodForTask(
    { task_id: taskId ?? "", work_date: workDate },
    { query: { enabled } },
  )
  return enabled ? lock.data : undefined
}

/** Why a time form can't save: its month is invoiced. A polite status, since it shows up
 *  while typing. */
export function LockedAlert({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <Alert variant="destructive" role="status" className={className}>
      <LockIcon />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}

/** "September 2026 ist für ACME abgerechnet (am 03.10.2026) …" under a time form. */
export function BilledLockNotice({
  lock,
  className,
}: {
  lock: BilledPeriodRead
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <LockedAlert className={className}>
      {t("billing.formLocked", {
        month: formatMonthYear(lock.month),
        customer: lock.customer.name,
        date: formatDate(lock.invoiced_on),
      })}
    </LockedAlert>
  )
}
