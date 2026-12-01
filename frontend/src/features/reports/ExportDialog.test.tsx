import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { TimeEntryRead } from "@/api/generated/model"

import { coveredRange, ExportDialog } from "./ExportDialog"

const downloadBlob = vi.fn()
vi.mock("./exportCustomerReport", () => ({
  downloadBlob: (...args: unknown[]) => downloadBlob(...args),
  downloadCustomerReport: vi.fn(),
  reportFileName: vi.fn(),
}))

function entry(work_date: string, billable = true): TimeEntryRead {
  return {
    id: work_date,
    work_date,
    user: { id: "u", name: "Anna", avatar_url: null },
    customer: { id: "c", name: "ACME" },
    project: { id: "p", key: "WEB", name: "Website" },
    task: { id: "t", key: "WEB-1", title: "Build", parent: null },
    note: "",
    duration_minutes: 60,
    billable,
    hourly_rate_cents: 10000,
  } as TimeEntryRead
}

describe("coveredRange", () => {
  const entries = [entry("2026-09-22"), entry("2026-09-03")]

  it("fills open ends from the first and last entry", () => {
    expect(coveredRange(entries, { from: null, to: null })).toEqual({
      from: "2026-09-03",
      to: "2026-09-22",
    })
    expect(coveredRange(entries, { from: "2026-09-01", to: null })).toEqual({
      from: "2026-09-01",
      to: "2026-09-22",
    })
  })

  it("takes today without entries", () => {
    expect(coveredRange([], { from: null, to: null }, "2026-12-01")).toEqual({
      from: "2026-12-01",
      to: "2026-12-01",
    })
  })
})

describe("ExportDialog", () => {
  it("offers only CSV without a customer and exports a task's time", async () => {
    const load = vi.fn().mockResolvedValue([entry("2026-09-03")])
    render(
      <ExportDialog
        open
        onOpenChange={() => {}}
        description="WEB-1"
        source={{
          customerName: null,
          task: { key: "WEB-1", title: "Build" },
          load,
        }}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Exportieren" }))

    await waitFor(() => expect(downloadBlob).toHaveBeenCalled())
    expect(load).toHaveBeenCalledWith({ from: null, to: null })
    const [blob, fileName] = downloadBlob.mock.calls[0] as [Blob, string]
    expect(fileName).toBe("zeiten_WEB-1_2026-09-03_2026-09-03.csv")
    // Internal by default: with rate and amount.
    expect(await blob.text()).toContain("Betrag (EUR)")
  })
})
