import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/api/fetcher"
import type { CostRateRead, UserRead } from "@/api/generated/model"

import { CostRateDialog } from "./CostRateDialog"

const update = vi.hoisted(() => ({ mutateAsync: vi.fn(), isPending: false }))
vi.mock("@/api/generated/costs/costs", () => ({
  useUpdateCostRate: () => update,
  useCreateCostRate: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const ben: UserRead = {
  id: "ben",
  name: "Ben",
  avatar_url: null,
  email: "ben@example.com",
  role: "member",
  active: false,
  locale: "de",
  keyboard_shortcuts: false,
}

const rate = (id: string, validFrom: string, cents: number): CostRateRead => ({
  id,
  user: { id: ben.id, name: ben.name, avatar_url: null },
  valid_from: validFrom,
  hourly_cost_cents: cents,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
})
const rates = [
  rate("first", "2026-01-01", 4500),
  rate("second", "2026-06-01", 5000),
]

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CostRateDialog user={ben} rates={rates} onOpenChange={() => {}} />
    </QueryClientProvider>,
  )
}

const removeButton = () =>
  screen.getByRole("button", { name: "Satz ab 01.06.2026 löschen" })

describe("CostRateDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    update.isPending = false
    update.mutateAsync.mockResolvedValue(rates[1])
  })

  it("asks before deleting a version, then offers an undo", async () => {
    renderDialog()

    fireEvent.click(removeButton())
    expect(update.mutateAsync).not.toHaveBeenCalled()
    const confirm = await screen.findByRole("alertdialog", {
      name: "Stundensatz löschen?",
    })
    expect(confirm).toHaveTextContent(
      "Der Satz von 50,00 €/h ab 01.06.2026 fällt weg.",
    )
    expect(confirm).toHaveTextContent("auch in vergangenen Auswertungen")

    fireEvent.click(screen.getByRole("button", { name: "Löschen" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Stundensatz gelöscht.",
        expect.anything(),
      ),
    )
    expect(update.mutateAsync).toHaveBeenCalledWith({
      rateId: "second",
      data: { archived: true },
    })

    // The toast's undo restores the version.
    const options = vi.mocked(toast.success).mock.calls[0]?.[1] as unknown as {
      action: { onClick: () => void }
    }
    options.action.onClick()
    await waitFor(() =>
      expect(update.mutateAsync).toHaveBeenLastCalledWith({
        rateId: "second",
        data: { archived: false },
      }),
    )
  })

  it("keeps the version when the confirmation is cancelled", async () => {
    renderDialog()

    fireEvent.click(removeButton())
    await screen.findByRole("alertdialog")
    fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(update.mutateAsync).not.toHaveBeenCalled()
  })

  it("can't delete while a request runs", () => {
    update.isPending = true
    renderDialog()

    expect(removeButton()).toBeDisabled()
  })

  it("explains a failed deletion", async () => {
    update.mutateAsync.mockRejectedValue(
      new ApiError(404, { detail: { code: "cost_rate_not_found" } }),
    )
    renderDialog()

    fireEvent.click(removeButton())
    await screen.findByRole("alertdialog")
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Diesen Stundensatz gibt es nicht mehr.",
      ),
    )
    expect(toast.success).not.toHaveBeenCalled()
  })
})
