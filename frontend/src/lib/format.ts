// All user-facing dates, times and amounts use de-DE, regardless of the UI language.
const LOCALE = "de-DE"

const dateFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium" })
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: "medium",
  timeStyle: "short",
})
const euroFormat = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: "EUR",
})
const decimalHoursFormat = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const monthFormat = new Intl.DateTimeFormat(LOCALE, { month: "long" })
const monthYearFormat = new Intl.DateTimeFormat(LOCALE, {
  month: "short",
  year: "numeric",
})

const fileSizeFormat = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: 1,
})

/** "830 B", "12 KB", "3,4 MB": the size of a file. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${fileSizeFormat.format(bytes / 1024 / 1024)} MB`
}

/** "Oktober": the month of a date or API day. */
export function formatMonth(value: Date | string): string {
  return monthFormat.format(toDate(value))
}

/** "Okt. 2026" */
export function formatMonthYear(value: Date | string): string {
  return monthYearFormat.format(toDate(value))
}

const yearFormat = new Intl.DateTimeFormat(LOCALE, { year: "numeric" })

/** "2026": the year of a date or API day. */
export function formatYear(value: Date | string): string {
  return yearFormat.format(toDate(value))
}

function toDate(value: Date | string): Date {
  return typeof value === "string" && ISO_DATE.test(value)
    ? parseIsoDate(value)
    : new Date(value)
}

/** 26.09.2026. Plain dates ("2026-09-26") are read as local days, so no time zone shifts them. */
export function formatDate(value: Date | string): string {
  return dateFormat.format(toDate(value))
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** "2026-09-26" (an API date) → that day at local midnight. */
export function parseIsoDate(value: string): Date {
  const [year = 0, month = 1, day = 1] = value.split("-").map(Number)
  return new Date(year, month - 1, day)
}

/** A local day → "2026-09-26" for the API. */
export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

const weekdayFormat = new Intl.DateTimeFormat(LOCALE, { weekday: "short" })
const dayMonthFormat = new Intl.DateTimeFormat(LOCALE, {
  day: "2-digit",
  month: "2-digit",
})

/** "Mo" for an API day (German, like every date in the app). */
export function formatWeekday(value: string): string {
  return weekdayFormat.format(parseIsoDate(value)).replace(".", "")
}

/** "21.09." for an API day. */
export function formatDayMonth(value: string): string {
  return dayMonthFormat.format(parseIsoDate(value))
}

/** "05.10.–09.10." for several days, "05.10." for one: short, for a timeline's rows. With
 *  `year` ("2026"), a day in another year shows it: "28.12.–04.01.2027". */
export function formatDayMonthRange(
  start: string,
  end: string,
  year?: string,
): string {
  const short = (day: string) =>
    year === undefined || day.startsWith(year)
      ? formatDayMonth(day)
      : formatDate(day)
  return start === end ? short(start) : `${short(start)}–${short(end)}`
}

const dayOfMonthFormat = new Intl.DateTimeFormat(LOCALE, { day: "numeric" })

/** "21" for an API day: the day of the month, e.g. under the weekday in a timeline. */
export function formatDayOfMonth(value: string): string {
  return dayOfMonthFormat.format(parseIsoDate(value))
}

/** 26.09.2026, 10:30 */
export function formatDateTime(value: Date | string): string {
  return dateTimeFormat.format(new Date(value))
}

/** 1.234,50 € (amounts are stored as integer cents) */
export function formatEuro(cents: number): string {
  return euroFormat.format(cents / 100)
}

/** 2:15 h (durations are stored as whole minutes) */
export function formatDuration(minutes: number): string {
  const sign = minutes < 0 ? "-" : ""
  const total = Math.abs(Math.round(minutes))
  const hours = Math.floor(total / 60)
  const rest = String(total % 60).padStart(2, "0")
  return `${sign}${hours}:${rest} h`
}

/** 2,25 (decimal hours, for CSV export and invoicing) */
export function formatDecimalHours(minutes: number): string {
  return decimalHoursFormat.format(minutes / 60)
}

/** 2,25 from hundredths of an hour (225): sums of hours already rounded per entry */
export function formatHundredthsOfHour(hundredths: number): string {
  return decimalHoursFormat.format(hundredths / 100)
}

/** Parses German amount input ("95", "95,5", "1.234,50", "95,50 €") into integer cents.
 *  Returns null for empty input and NaN for anything that isn't an amount. */
export function parseEuro(input: string): number | null {
  const value = input.replace(/€/g, "").replace(/\s/g, "")
  if (value === "") return null
  if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(value)) return Number.NaN
  const [euros = "0", cents = ""] = value.replace(/\./g, "").split(",")
  const sign = euros.startsWith("-") ? -1 : 1
  return sign * (Math.abs(Number(euros)) * 100 + Number(cents.padEnd(2, "0")))
}

/** "95,50" for prefilling amount inputs (no currency sign). */
export function formatEuroInput(cents: number | null | undefined): string {
  return cents == null ? "" : decimalHoursFormat.format(cents / 100)
}

const hoursInputFormat = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: 2,
  useGrouping: false,
})

/** Parses German hour input ("40", "12,5", "1.000") into whole minutes.
 *  Returns null for empty input and NaN for anything that isn't a number of hours. */
export function parseHours(input: string): number | null {
  const value = input.replace(/h/gi, "").replace(/\s/g, "")
  if (value === "") return null
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(value)) return Number.NaN
  return Math.round(Number(value.replace(/\./g, "").replace(",", ".")) * 60)
}

/** "12,5" for prefilling hour inputs. */
export function formatHoursInput(minutes: number | null | undefined): string {
  return minutes == null ? "" : hoursInputFormat.format(minutes / 60)
}

/** 1:05:09 (a running timer, from whole seconds) */
export function formatElapsed(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0")
  const rest = String(total % 60).padStart(2, "0")
  return `${hours}:${minutes}:${rest}`
}

/** Parses duration input into whole minutes: "1:30" (h:mm), "1,5" or "2" (hours),
 *  "45m" / "45 min" (minutes). Returns null for empty input and NaN for anything else.
 *  Callers check the range (a time entry and an estimate allow different maximums). */
export function parseDuration(input: string): number | null {
  const value = input.replace(/\s/g, "").toLowerCase()
  if (value === "") return null
  const clock = /^(\d{1,5}):([0-5]\d)h?$/.exec(value)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  const minutes = /^(\d{1,6})(m|min)$/.exec(value)
  if (minutes) return Number(minutes[1])
  const hours = /^(\d{1,5})(,\d{1,2})?h?$/.exec(value)
  if (hours)
    return Math.round(Number(value.replace(/h$/, "").replace(",", ".")) * 60)
  return Number.NaN
}

/** "1:30" for prefilling duration inputs. */
export function formatDurationInput(
  minutes: number | null | undefined,
): string {
  return minutes == null ? "" : formatDuration(minutes).replace(" h", "")
}

const percentFormat = new Intl.NumberFormat(LOCALE, {
  style: "percent",
  maximumFractionDigits: 0,
})

/** 72 % (from a ratio, 0.72) */
export function formatPercent(ratio: number): string {
  return percentFormat.format(ratio)
}

const factorFormat = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

/** 1,3× (from a ratio, 1.3: e.g. logged time over the estimate) */
export function formatFactor(ratio: number): string {
  return `${factorFormat.format(ratio)}×`
}

const monthLongFormat = new Intl.DateTimeFormat(LOCALE, {
  month: "long",
  year: "numeric",
})

/** "Oktober 2026" for an API day. */
export function formatMonthLong(value: string): string {
  return monthLongFormat.format(parseIsoDate(value))
}

/** 08:00 (the API sends clock times as "08:00:00") */
export function formatClock(value: string): string {
  return value.slice(0, 5)
}

/** 08:00–12:00 */
export function formatClockRange(start: string, end: string): string {
  return `${formatClock(start)}–${formatClock(end)}`
}

/** "+3:30 h" or "-3:30 h": an overtime balance (same minus as formatDuration). */
export function formatBalance(minutes: number): string {
  return minutes > 0 ? `+${formatDuration(minutes)}` : formatDuration(minutes)
}

/** Hours per week from a schedule's minutes per weekday, e.g. "36:00 h". */
export function formatWeekTotal(weekdayMinutes: number[]): string {
  return formatDuration(
    weekdayMinutes.reduce((sum, minutes) => sum + minutes, 0),
  )
}

/** "08.10.2026" for one day, "08.10.2026 – 09.10.2026" for several. */
export function formatDateRange(start: string, end: string): string {
  return start === end
    ? formatDate(start)
    : `${formatDate(start)} – ${formatDate(end)}`
}
