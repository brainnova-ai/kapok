import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { RateApplied, RateScope } from "@/api/generated/model"
import {
  applyCustomerRate,
  applyProjectRate,
  useApplyCustomerRate,
  useApplyProjectRate,
} from "@/api/generated/rates/rates"
import { queryPrefixesFor, refresh } from "@/api/liveUpdates"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDuration, formatEuro } from "@/lib/format"

/** Whose new rate: a customer's (for its projects without their own) or a project's. */
export interface RateTarget {
  kind: "customer" | "project"
  id: string
  name: string
  rateCents: number
}

type Choice = RateScope | "none"

/** After a rate changed (admins): it applies to new time; this asks whether to apply it to
 *  time already logged too, with what each choice would change. Invoiced months stay as
 *  they are. */
export function ApplyRateDialog({
  target,
  onClose,
}: {
  target: RateTarget | null
  onClose: () => void
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {/* Keyed so each new rate asks afresh. */}
        {target && (
          <ApplyRateForm
            key={`${target.id}-${target.rateCents}`}
            target={target}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function useDryRun(target: RateTarget, scope: RateScope) {
  return useQuery({
    queryKey: [
      "rates-dry-run",
      target.kind,
      target.id,
      target.rateCents,
      scope,
    ],
    queryFn: () => {
      const data = { scope, dry_run: true }
      return target.kind === "customer"
        ? applyCustomerRate(target.id, data)
        : applyProjectRate(target.id, data)
    },
    staleTime: 0,
    gcTime: 0,
  })
}

function ApplyRateForm({
  target,
  onClose,
}: {
  target: RateTarget
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const unrated = useDryRun(target, "unrated")
  const open = useDryRun(target, "open")
  const customer = useApplyCustomerRate()
  const project = useApplyProjectRate()
  const [picked, setPicked] = useState<Choice | null>(null)
  const pending = customer.isPending || project.isPending
  // Time without a rate is the usual case (e.g. imported); else all open time.
  const choice: Choice =
    picked ??
    ((unrated.data?.entries ?? 0) > 0
      ? "unrated"
      : (open.data?.entries ?? 0) > 0
        ? "open"
        : "none")
  const loading = unrated.isPending || open.isPending
  const locked = open.data?.locked_entries ?? 0

  async function save() {
    if (choice === "none") return onClose()
    const data = { scope: choice, dry_run: false }
    try {
      const applied =
        target.kind === "customer"
          ? await customer.mutateAsync({ customerId: target.id, data })
          : await project.mutateAsync({ projectId: target.id, data })
      // In the background: the dialog closes now, the pages catch up.
      void refresh(queryClient, queryPrefixesFor(["time_entries"]))
      toast.success(
        t("rates.apply.done", {
          duration: formatDuration(applied.minutes),
          count: applied.entries,
        }),
      )
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const option = (value: Choice, label: string, result?: RateApplied) => (
    <FieldLabel>
      <Field orientation="horizontal">
        <RadioGroupItem
          value={value}
          disabled={result !== undefined && result.entries === 0}
        />
        <FieldContent>
          <span>{label}</span>
          {result && (
            <FieldDescription>
              {result.entries === 0
                ? t("rates.apply.nothing")
                : t("rates.apply.affects", {
                    duration: formatDuration(result.minutes),
                    count: result.entries,
                  })}
            </FieldDescription>
          )}
        </FieldContent>
      </Field>
    </FieldLabel>
  )

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("rates.apply.title")}</DialogTitle>
        <DialogDescription>
          {t(
            target.kind === "customer"
              ? "rates.apply.descriptionCustomer"
              : "rates.apply.descriptionProject",
            { name: target.name, rate: formatEuro(target.rateCents) },
          )}
        </DialogDescription>
      </DialogHeader>
      {loading ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-8" />
        </div>
      ) : (
        <RadioGroup
          value={choice}
          onValueChange={(value) => setPicked(value as Choice)}
          aria-label={t("rates.apply.title")}
        >
          {option("unrated", t("rates.apply.unrated"), unrated.data)}
          {option("open", t("rates.apply.open"), open.data)}
          {option("none", t("rates.apply.none"))}
        </RadioGroup>
      )}
      {locked > 0 && (
        <p className="text-muted-foreground text-sm">
          {t("rates.apply.locked", { count: locked })}
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={pending}>
          {t("rates.apply.later")}
        </Button>
        <Button onClick={() => void save()} disabled={pending || loading}>
          {t("rates.apply.confirm")}
        </Button>
      </DialogFooter>
    </>
  )
}
