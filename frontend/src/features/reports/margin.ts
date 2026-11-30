import type { TimeTotals } from "@/api/generated/model"

export interface Margin {
  /** Billable revenue minus the internal cost of all hours (may be negative). */
  cents: number
  /** The margin as a share of the revenue; null without revenue. */
  ratio: number | null
}

/** Whether report figures include costs (admins only); cost and margin show then. */
export function hasCosts(totals: Pick<TimeTotals, "cost_cents">): boolean {
  return totals.cost_cents != null
}

/** The margin of report totals, or null when the report has no costs (members). */
export function margin(
  totals: Pick<TimeTotals, "billable_value_cents" | "cost_cents">,
): Margin | null {
  if (totals.cost_cents == null) return null
  const cents = totals.billable_value_cents - totals.cost_cents
  return {
    cents,
    ratio:
      totals.billable_value_cents > 0
        ? cents / totals.billable_value_cents
        : null,
  }
}

/** The text color of a margin: red for a loss. Shared by table cells and the KPI tile. */
export function marginTone(
  result: Margin | null,
): "text-destructive" | undefined {
  return result !== null && result.cents < 0 ? "text-destructive" : undefined
}

export interface MarginGaps {
  /** Hours without an internal rate: they count as 0 € cost, so the margin is too high. */
  uncostedMinutes: number
  /** Billable hours without a billing rate: cost without revenue, so the margin is too low. */
  unratedMinutes: number
}

/** The hours a margin leaves out, or null when it is complete or there are no costs. */
export function marginGaps(
  totals: Pick<
    TimeTotals,
    "cost_cents" | "uncosted_minutes" | "unrated_billable_minutes"
  >,
): MarginGaps | null {
  if (totals.cost_cents == null) return null
  const uncostedMinutes = totals.uncosted_minutes ?? 0
  const unratedMinutes = totals.unrated_billable_minutes
  return uncostedMinutes > 0 || unratedMinutes > 0
    ? { uncostedMinutes, unratedMinutes }
    : null
}
