import { expect, it, vi } from "vitest"

import {
  type ReportDocumentProps,
  renderCustomerReport,
} from "./CustomerReportPdf"

// Use the actual Inter files: Vite's asset URLs aren't fetchable in a Node test.
// The replace drops the slash in "/C:/...", the pathname of a Windows file URL.
vi.mock("@fontsource/inter/files/inter-latin-400-normal.woff?url", () => {
  const path =
    "../../../node_modules/@fontsource/inter/files/inter-latin-400-normal.woff"
  const { pathname } = new URL(path, import.meta.url)
  return {
    default: decodeURIComponent(pathname).replace(/^\/(?=[A-Za-z]:)/, ""),
  }
})
vi.mock("@fontsource/inter/files/inter-latin-500-normal.woff?url", () => {
  const path =
    "../../../node_modules/@fontsource/inter/files/inter-latin-500-normal.woff"
  const { pathname } = new URL(path, import.meta.url)
  return {
    default: decodeURIComponent(pathname).replace(/^\/(?=[A-Za-z]:)/, ""),
  }
})
vi.mock("@fontsource/inter/files/inter-latin-600-normal.woff?url", () => {
  const path =
    "../../../node_modules/@fontsource/inter/files/inter-latin-600-normal.woff"
  const { pathname } = new URL(path, import.meta.url)
  return {
    default: decodeURIComponent(pathname).replace(/^\/(?=[A-Za-z]:)/, ""),
  }
})

// Renders two real PDFs with embedded fonts: about half a second alone, but it can pass
// Vitest's default 5 s when the machine is busy (the full suite in parallel, dev servers,
// a browser), so this test gets more time than the others.
it("keeps thousands separators mapped after an export containing a colon", {
  timeout: 20_000,
}, async () => {
  const totals = {
    hundredths: 1500,
    billableHundredths: 1500,
    amountCents: 142500,
    unratedHundredths: 0,
  }
  const props: ReportDocumentProps = {
    customerName: "ACME: GmbH",
    withAmounts: false,
    logo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    report: {
      ...totals,
      projects: [
        {
          ...totals,
          project: {
            id: "p",
            key: "WEB",
            name: "Website",
            color: "teal",
            is_template: false,
          },
          tasks: [
            {
              ...totals,
              task: {
                id: "t",
                key: "WEB-1",
                title: "Migration",
                parent: null,
              },
              entries: [],
            },
          ],
        },
      ],
    },
    labels: {
      title: "Stundenbericht",
      period: "September 2026",
      included: "Alle Zeiten",
      createdAt: "09.10.2026",
      date: "Datum",
      person: "Person",
      note: "Tätigkeit",
      hours: "Stunden",
      amount: "Betrag",
      taskTotal: "Summe",
      projectTotal: (name) => `Summe ${name} (Projekt)`,
      totalHours: "Stunden gesamt",
      billableHours: "Abrechenbar",
      netAmount: "Nettobetrag",
      notBillable: "Nicht abrechenbar",
      noRate: "Kein Stundensatz",
      unrated: (hours) => hours,
      noTime: "Keine Zeiten",
      page: (page, total) => `${page} / ${total}`,
    },
  }
  // The first export without a wordmark: the app's name stands in its place.
  await renderCustomerReport({ ...props, logo: null })
  const blob = await renderCustomerReport({ ...props, withAmounts: true })
  const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()), (byte) =>
    String.fromCharCode(byte),
  ).join("")
  const maps: string[] = []
  for (const match of bytes.matchAll(/stream\n([\s\S]*?)\nendstream/g)) {
    let stream: string
    try {
      const compressed = Uint8Array.from(match[1] ?? "", (char) =>
        char.charCodeAt(0),
      )
      const decompressed = new Blob([compressed])
        .stream()
        .pipeThrough(new DecompressionStream("deflate"))
      stream = await new Response(decompressed).text()
    } catch {
      continue // Images and font programs need not be deflate streams.
    }
    if (stream.includes("begincmap")) maps.push(stream)
  }
  expect(maps).toHaveLength(3)
  // An unmapped period makes textkit miscount characters and drop the preceding
  // digit from the PDF. Every embedded glyph must have its Unicode mapping.
  for (const map of maps) expect(map).not.toContain("<>")
})
