import { describe, expect, it } from "vitest"

import {
  formatBalance,
  formatDate,
  formatDateRange,
  formatDateTime,
  formatDayMonthRange,
  formatDecimalHours,
  formatDuration,
  formatDurationInput,
  formatElapsed,
  formatEuro,
  formatEuroInput,
  formatFactor,
  formatHoursInput,
  formatHundredthsOfHour,
  formatMonth,
  formatMonthYear,
  formatWeekTotal,
  formatYear,
  parseDuration,
  parseEuro,
  parseHours,
  parseIsoDate,
  toIsoDate,
} from "./format"

// Intl uses a no-break space before "€"; normalize it so expectations stay readable.
const plain = (value: string) => value.replace(/ | /g, " ")

describe("format (de-DE)", () => {
  it("formats dates and date-times", () => {
    const date = new Date(2026, 8, 26, 10, 30)
    expect(formatDate(date)).toBe("26.09.2026")
    expect(formatDateTime(date)).toBe("26.09.2026, 10:30")
  })

  it("formats short day ranges", () => {
    expect(formatDayMonthRange("2026-10-05", "2026-10-09")).toBe(
      "05.10.–09.10.",
    )
    expect(formatDayMonthRange("2026-11-12", "2026-11-12")).toBe("12.11.")
    expect(formatDayMonthRange("2026-12-28", "2027-01-04", "2026")).toBe(
      "28.12.–04.01.2027",
    )
    expect(formatDayMonthRange("2206-03-01", "2206-03-01", "2026")).toBe(
      "01.03.2206",
    )
    // Across New Year's Eve, still without the year.
    expect(formatDayMonthRange("2026-12-28", "2027-01-04")).toBe(
      "28.12.–04.01.",
    )
  })

  it("formats months and years", () => {
    expect(formatMonth(new Date(2026, 9, 7))).toBe("Oktober")
    expect(formatMonthYear("2026-10-01")).toBe("Okt. 2026")
    // A plain day is a local one: New Year's Day stays in its year.
    expect(formatYear("2027-01-01")).toBe("2027")
  })

  it("formats cents as euros", () => {
    expect(plain(formatEuro(123450))).toBe("1.234,50 €")
    expect(plain(formatEuro(0))).toBe("0,00 €")
  })

  it("formats minutes as h:mm", () => {
    expect(formatDuration(135)).toBe("2:15 h")
    expect(formatDuration(5)).toBe("0:05 h")
    expect(formatDuration(0)).toBe("0:00 h")
    expect(formatDuration(-90)).toBe("-1:30 h")
  })

  it("formats minutes as decimal hours", () => {
    expect(formatDecimalHours(135)).toBe("2,25")
    expect(formatDecimalHours(20)).toBe("0,33")
  })

  it("formats hundredths of an hour", () => {
    expect(formatHundredthsOfHour(99)).toBe("0,99")
    expect(formatHundredthsOfHour(123456)).toBe("1.234,56")
  })

  it("formats ratios as factors with one decimal", () => {
    expect(formatFactor(1.3)).toBe("1,3×")
    expect(formatFactor(1)).toBe("1,0×")
    expect(formatFactor(0.25)).toBe("0,3×")
    expect(formatFactor(0)).toBe("0,0×")
  })
})

describe("parseEuro", () => {
  it.each([
    ["95", 9500],
    ["95,5", 9550],
    ["95,50", 9550],
    ["1.234,50", 123450],
    ["1234,5", 123450],
    [" 95,50 € ", 9550],
    ["0", 0],
    ["-5", -500],
  ])("parses %j as %i cents", (input, cents) => {
    expect(parseEuro(input)).toBe(cents)
  })

  it("returns null for empty input", () => {
    expect(parseEuro("")).toBeNull()
    expect(parseEuro("  ")).toBeNull()
  })

  it.each(["abc", "95.5", "95,555", "1.23,00", "9,5,0"])(
    "rejects %j",
    (input) => {
      expect(parseEuro(input)).toBeNaN()
    },
  )

  it("round-trips with formatEuroInput", () => {
    expect(formatEuroInput(123450)).toBe("1.234,50")
    expect(parseEuro(formatEuroInput(123450))).toBe(123450)
    expect(formatEuroInput(null)).toBe("")
  })

  it("parses German hour input into minutes", () => {
    expect(parseHours("40")).toBe(2400)
    expect(parseHours("12,5")).toBe(750)
    expect(parseHours("1.000 h")).toBe(60000)
    expect(parseHours("  ")).toBeNull()
    expect(parseHours("12.5")).toBeNaN()
    expect(parseHours("-3")).toBeNaN()
  })

  it("formats minutes for hour inputs", () => {
    expect(formatHoursInput(750)).toBe("12,5")
    expect(formatHoursInput(60000)).toBe("1000")
    expect(formatHoursInput(null)).toBe("")
  })

  it("reads and writes API dates as local days", () => {
    expect(formatDate("2026-10-01")).toBe("01.10.2026")
    expect(parseIsoDate("2026-10-01")).toEqual(new Date(2026, 9, 1))
    expect(toIsoDate(new Date(2026, 9, 1, 23, 59))).toBe("2026-10-01")
  })
})

describe("durations", () => {
  it("formats a running timer", () => {
    expect(formatElapsed(0)).toBe("0:00:00")
    expect(formatElapsed(3909.7)).toBe("1:05:09")
    expect(formatElapsed(-5)).toBe("0:00:00")
  })

  it.each([
    ["1:30", 90],
    ["0:05", 5],
    ["1,5", 90],
    ["2", 120],
    ["2h", 120],
    ["0,25 h", 15],
    ["45m", 45],
    ["45 min", 45],
    ["120", 7200],
    ["120:30", 7230],
  ])("parses %j as %i minutes", (input, minutes) => {
    expect(parseDuration(input)).toBe(minutes)
  })

  it.each(["abc", "1:75", "1.5", "-1", "1:30:00"])("rejects %j", (input) => {
    expect(parseDuration(input)).toBeNaN()
  })

  it("returns null for empty input and round-trips", () => {
    expect(parseDuration(" ")).toBeNull()
    expect(formatDurationInput(90)).toBe("1:30")
    expect(parseDuration(formatDurationInput(605))).toBe(605)
    expect(formatDurationInput(null)).toBe("")
  })
})

describe("capacity formats", () => {
  it("signs the overtime balance with the same minus as durations", () => {
    expect(formatBalance(210)).toBe("+3:30 h")
    expect(formatBalance(-90)).toBe("-1:30 h")
    expect(formatBalance(0)).toBe("0:00 h")
  })

  it("adds up a week and names a date range", () => {
    expect(formatWeekTotal([480, 480, 480, 480, 240, 0, 0])).toBe("36:00 h")
    expect(formatDateRange("2026-10-08", "2026-10-08")).toBe("08.10.2026")
    expect(formatDateRange("2026-10-08", "2026-10-09")).toBe(
      "08.10.2026 – 09.10.2026",
    )
  })
})
