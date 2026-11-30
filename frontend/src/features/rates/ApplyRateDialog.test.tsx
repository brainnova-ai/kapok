import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { RateApply } from "@/api/generated/model"

import { ApplyRateDialog } from "./ApplyRateDialog"

const dryRun = vi.hoisted(() => vi.fn())
const apply = vi.hoisted(() => vi.fn())

vi.mock("@/api/generated/rates/rates", () => ({
  applyCustomerRate: dryRun,
  applyProjectRate: dryRun,
  useApplyCustomerRate: () => ({ mutateAsync: apply, isPending: false }),
  useApplyProjectRate: () => ({ mutateAsync: apply, isPending: false }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function renderDialog(onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApplyRateDialog
        target={{
          kind: "customer",
          id: "c1",
          name: "Globex",
          rateCents: 18_000,
        }}
        onClose={onClose}
      />
    </QueryClientProvider>,
  )
  return onClose
}

describe("ApplyRateDialog", () => {
  beforeEach(() => {
    dryRun.mockReset()
    apply.mockReset()
    dryRun.mockImplementation((_id: string, data: RateApply) =>
      Promise.resolve(
        data.scope === "unrated"
          ? { entries: 12, minutes: 600, locked_entries: 0 }
          : { entries: 20, minutes: 900, locked_entries: 3 },
      ),
    )
  })

  it("shows what each choice changes and applies the rate to time without one", async () => {
    apply.mockResolvedValue({ entries: 12, minutes: 600, locked_entries: 0 })
    const onClose = renderDialog()

    expect(await screen.findByText("12 Einträge, 10:00 h")).toBeVisible()
    expect(screen.getByText("20 Einträge, 15:00 h")).toBeVisible()
    expect(
      screen.getByText(
        "3 Einträge in abgerechneten Monaten bleiben, wie sie sind.",
      ),
    ).toBeVisible()
    expect(
      screen.getByRole("radio", { name: /Nur Zeiten ohne Stundensatz/ }),
    ).toBeChecked()
    // Asked without changing anything.
    expect(dryRun.mock.calls.map((call) => call[1])).toEqual(
      expect.arrayContaining([
        { scope: "unrated", dry_run: true },
        { scope: "open", dry_run: true },
      ]),
    )

    fireEvent.click(screen.getByRole("button", { name: "Übernehmen" }))
    await waitFor(() =>
      expect(apply).toHaveBeenCalledWith({
        customerId: "c1",
        data: { scope: "unrated", dry_run: false },
      }),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it("changes nothing when only new time should get it", async () => {
    const onClose = renderDialog()
    fireEvent.click(
      await screen.findByRole("radio", { name: /nur neue Zeiten/ }),
    )
    fireEvent.click(screen.getByRole("button", { name: "Übernehmen" }))

    expect(onClose).toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
  })
})
