import type { TimeEntryRead } from "@/api/generated/model"
import { formatDate, formatDecimalHours, formatEuroInput } from "@/lib/format"

export interface CsvLabels {
  headers: {
    date: string
    person: string
    customer: string
    project: string
    task: string
    title: string
    note: string
    hours: string
    billable: string
    rate: string
    amount: string
  }
  yes: string
  no: string
}

/** An entry's minutes as billed hours: rounded to two decimals, counted in hundredths
 *  (50 min → 83, i.e. 0,83 h). Sums add up these rounded lines, so they match. */
export function billedHundredths(minutes: number): number {
  return Math.round((minutes * 100) / 60)
}

/** Billed hours times the saved rate, in whole cents (0 when not billable or unrated),
 *  so every line reads hours × rate = amount. The backend's billable value uses the same
 *  rule (entry_value_cents), so reports, CSV and hours report agree. */
export function entryAmountCents(entry: TimeEntryRead): number {
  if (!entry.billable || entry.hourly_rate_cents === null) return 0
  return Math.round(
    (billedHundredths(entry.duration_minutes ?? 0) * entry.hourly_rate_cents) /
      100,
  )
}

/** Byte order mark: tells Excel the file is UTF-8. */
export const BOM = String.fromCharCode(0xfeff)

function cell(value: string): string {
  return /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Entries as CSV the way German Excel opens it: semicolons, decimal commas, de-DE dates,
 *  and a byte order mark so umlauts survive. Running timers are left out. Without
 *  amounts (for the customer), the rate and amount columns are left out too. */
export function timeEntriesCsv(
  entries: TimeEntryRead[],
  labels: CsvLabels,
  { withAmounts = true }: { withAmounts?: boolean } = {},
): string {
  const { headers } = labels
  const money = (...cells: string[]) => (withAmounts ? cells : [])
  const rows = [
    [
      headers.date,
      headers.person,
      headers.customer,
      headers.project,
      headers.task,
      headers.title,
      headers.note,
      headers.hours,
      headers.billable,
      ...money(headers.rate, headers.amount),
    ],
    ...[...entries]
      .filter((entry) => entry.duration_minutes !== null)
      .sort(
        (a, b) =>
          a.work_date.localeCompare(b.work_date) ||
          a.user.name.localeCompare(b.user.name),
      )
      .map((entry) => [
        formatDate(entry.work_date),
        entry.user.name,
        entry.customer.name,
        entry.project.name,
        entry.task.key,
        entry.task.title,
        entry.note,
        formatDecimalHours(entry.duration_minutes ?? 0),
        entry.billable ? labels.yes : labels.no,
        ...money(
          formatEuroInput(entry.hourly_rate_cents),
          entry.billable ? formatEuroInput(entryAmountCents(entry)) : "",
        ),
      ]),
  ]
  return `${BOM}${rows.map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`
}
