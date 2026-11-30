import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from "@tanstack/react-query"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { getReadNotificationsMutationKey } from "@/api/generated/notifications/notifications"

import { SaveIndicator } from "./SaveIndicator"

function Saver({
  run,
  mutationKey,
}: {
  run: () => Promise<unknown>
  mutationKey?: readonly unknown[]
}) {
  const save = useMutation({ mutationFn: run, mutationKey })
  return (
    <button type="button" onClick={() => save.mutate()}>
      save
    </button>
  )
}

function setup(run: () => Promise<unknown>, mutationKey?: readonly unknown[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SaveIndicator />
      <Saver run={run} mutationKey={mutationKey} />
    </QueryClientProvider>,
  )
}

describe("SaveIndicator", () => {
  afterEach(() => vi.useRealTimers())

  it("shows saving, then saved for a moment", async () => {
    vi.useFakeTimers()
    let finish = () => {}
    setup(() => new Promise<void>((resolve) => (finish = resolve)))

    expect(screen.getByRole("status")).toHaveTextContent("")
    fireEvent.click(screen.getByText("save"))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole("status")).toHaveTextContent("Speichert …")

    await act(async () => finish())
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole("status")).toHaveTextContent("Gespeichert")

    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(screen.getByRole("status")).toHaveTextContent("")
  })

  it("says nothing after a failed save (its toast does)", async () => {
    setup(() => Promise.reject(new Error("offline")))
    fireEvent.click(screen.getByText("save"))
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(screen.getByRole("status")).toHaveTextContent("")
  })

  it("ignores reading notifications", async () => {
    setup(() => Promise.resolve(), getReadNotificationsMutationKey())
    fireEvent.click(screen.getByText("save"))
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(screen.getByRole("status")).toHaveTextContent("")
  })
})
