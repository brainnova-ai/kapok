import { brand } from "@brand/brand"
import type { TimeEntryRead } from "@/api/generated/model"

import { formatDate, parseIsoDate, toIsoDate } from "@/lib/format"

import type { ReportLabels } from "./CustomerReportPdf"
import { type BillableFilter, buildCustomerReport } from "./customerReport"

/** "Stundenbericht ACME GmbH 09-2026.pdf" for a whole calendar month, otherwise with
 *  both days ("… 01.09.2026-15.09.2026.pdf"). Characters file systems refuse are dropped. */
export function reportFileName(
  title: string,
  customerName: string,
  range: { from: string; to: string },
): string {
  const from = parseIsoDate(range.from)
  const to = parseIsoDate(range.to)
  const lastOfMonth = new Date(from.getFullYear(), from.getMonth() + 1, 0)
  const wholeMonth = from.getDate() === 1 && range.to === toIsoDate(lastOfMonth)
  const period = wholeMonth
    ? `${String(from.getMonth() + 1).padStart(2, "0")}-${from.getFullYear()}`
    : `${formatDate(from)}-${formatDate(to)}`
  const name = `${title} ${customerName} ${period}`
  return `${name
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, " ")
    .trim()}.pdf`
}

/** The organization's wordmark as a PNG data URL (react-pdf embeds PNG and JPG, not
 *  SVG), drawn at four times its printed height so it stays sharp; null without one. */
async function logoPng(): Promise<string | null> {
  if (!brand.wordmark) return null
  const logoSvg = await brand.wordmark.loadSvg()
  const [, , width = 1, height = 1] = (
    /viewBox="([^"]+)"/.exec(logoSvg)?.[1] ?? ""
  )
    .split(/\s+/)
    .map(Number)
  const pixelHeight = 4 * 16
  const pixelWidth = Math.round((width / height) * pixelHeight)
  // An explicit size, or some browsers draw an SVG without one at 0×0.
  const sized = logoSvg.replace(
    "<svg ",
    `<svg width="${pixelWidth}" height="${pixelHeight}" `,
  )
  const url = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = pixelWidth
    canvas.height = pixelHeight
    canvas.getContext("2d")?.drawImage(image, 0, 0, pixelWidth, pixelHeight)
    return canvas.toDataURL("image/png")
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Builds the hours report as a PDF and downloads it. The PDF renderer loads only now. */
export async function downloadCustomerReport({
  entries,
  filter,
  customerName,
  scope = null,
  withAmounts,
  fileName,
  labels,
}: {
  entries: TimeEntryRead[]
  filter: BillableFilter
  customerName: string
  scope?: string | null
  withAmounts: boolean
  fileName: string
  labels: ReportLabels
}): Promise<void> {
  const [{ renderCustomerReport }, logo] = await Promise.all([
    import("./CustomerReportPdf"),
    logoPng(),
  ])
  const blob = await renderCustomerReport({
    report: buildCustomerReport(entries, filter),
    customerName,
    scope,
    withAmounts: withAmounts && filter !== "non_billable",
    logo,
    labels,
  })
  downloadBlob(blob, fileName)
}

/** Saves a file the browser made under the given name. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}
