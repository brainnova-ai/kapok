import type { ProjectEstimate } from "@/api/generated/model"

export interface EstimateRow {
  name: string
  estimate: number
  /** Logged time up to the estimate. */
  logged: number
  /** Logged time beyond the estimate. */
  over: number
  /** What's left until the estimate. */
  open: number
  /** Where the bar ends: the estimate, or the logged total when it went over. */
  end: number
}

/** Each project's estimate, split into the segments of one bar (minutes). */
export function estimateRows(estimates: ProjectEstimate[]): EstimateRow[] {
  return estimates.map((row) => {
    const estimate = row.estimate_minutes
    const total = row.logged_minutes
    return {
      name: row.project.name,
      estimate,
      logged: Math.min(total, estimate),
      over: Math.max(0, total - estimate),
      open: Math.max(0, estimate - total),
      end: Math.max(estimate, total),
    }
  })
}

export type LabelTone = "onLogged" | "onOpen" | "onOver" | "outside"

export interface BarLabel {
  text: string
  x: number
  anchor: "start" | "end"
  tone: LabelTone
}

const PAD = 6

/** Where a bar's numbers go (px): each inside the end of its segment when it fits;
 *  the logged time otherwise just after the teal, in the rest of the bar; whatever
 *  still doesn't fit goes right of the bar ("0:10 h / 0:30 h"). */
export function placeLabels(
  row: EstimateRow,
  bar: { start: number; pxPerMinute: number },
  textWidth: (text: string) => number,
  format: (minutes: number) => string,
): BarLabel[] {
  const loggedEnd = bar.start + row.logged * bar.pxPerMinute
  const barEnd = bar.start + row.end * bar.pxPerMinute
  const restTone: LabelTone = row.over > 0 ? "onOver" : "onOpen"
  const restWidth = barEnd - loggedEnd
  const fits = (text: string, room: number) => textWidth(text) + 2 * PAD <= room

  const labels: BarLabel[] = []
  const outside: string[] = []
  const endText = row.end > row.logged ? format(row.end) : null
  const endInside = endText !== null && fits(endText, restWidth)

  if (row.logged > 0) {
    const text = format(row.logged)
    const roomAfter =
      restWidth - (endInside && endText ? textWidth(endText) + PAD : 0)
    if (fits(text, loggedEnd - bar.start)) {
      labels.push({ text, x: loggedEnd - PAD, anchor: "end", tone: "onLogged" })
    } else if (endText !== null && fits(text, roomAfter)) {
      labels.push({ text, x: loggedEnd + PAD, anchor: "start", tone: restTone })
    } else {
      outside.push(text)
    }
  }
  if (endText !== null) {
    if (endInside) {
      labels.push({
        text: endText,
        x: barEnd - PAD,
        anchor: "end",
        tone: restTone,
      })
    } else {
      outside.push(endText)
    }
  }
  if (outside.length > 0) {
    labels.push({
      text: outside.join(" / "),
      x: barEnd + PAD,
      anchor: "start",
      tone: "outside",
    })
  }
  return labels
}
