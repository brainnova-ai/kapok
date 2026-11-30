import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  digestTimeItems,
  NotificationSettingsDialog,
} from "./NotificationSettingsDialog"

const update = vi.hoisted(() => vi.fn())
vi.mock("@/api/generated/users/users", () => ({
  getGetMeQueryKey: () => ["/api/users/me"],
  useGetMe: () => ({
    data: {
      notifications_off: ["budget"],
      email_mentions: true,
      email_digest: true,
      digest_at: "07:30:00",
    },
  }),
  useUpdateMe: () => ({ mutateAsync: update, isPending: false }),
}))

vi.mock("@/lib/instance", () => ({
  useInstance: () => ({ signInDomain: null, mailSender: "kapok@example.com" }),
}))

describe("NotificationSettingsDialog", () => {
  it("names the address emails come from", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NotificationSettingsDialog open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(screen.getByText(/^Von kapok@example\.com\./)).toBeInTheDocument()
  })

  it("has a switch for budgets and for the plan's conflicts", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NotificationSettingsDialog open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )
    const budgets = screen.getByRole("switch", { name: "Budgets" })
    const plan = screen.getByRole("switch", { name: "Konflikte im Plan" })
    expect(budgets).not.toBeChecked()
    expect(plan).toBeChecked()
    expect(
      screen.getByText(
        "Das Budget eines Projekts ist zu 80 % oder ganz verbraucht. Als Admin für alle Projekte, sonst für die, an denen du arbeitest.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Ab Freitag ein Blick auf die kommende Woche, wenn darin mehr Arbeit für dich geplant ist, als du Zeit hast. Als Admin auch, wie viele Konflikte der Plan hat.",
      ),
    ).toBeInTheDocument()

    fireEvent.click(plan)
    expect(update).toHaveBeenCalledWith({
      data: { notifications_off: ["budget", "plan_conflicts"] },
    })
  })

  it("switches the morning digest off by email only", () => {
    update.mockClear()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NotificationSettingsDialog open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )
    const digest = screen.getByRole("switch", {
      name: "Tägliche Zusammenfassung",
    })
    expect(digest).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Erwähnungen sofort" }),
    ).toBeChecked()
    fireEvent.click(digest)
    expect(update).toHaveBeenCalledWith({ data: { email_digest: false } })
  })

  it("offers the summary's time every half hour, with its own as picked", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NotificationSettingsDialog open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(
      screen.getByRole("combobox", { name: "Uhrzeit der Zusammenfassung" }),
    ).toHaveTextContent("07:30")

    const items = digestTimeItems("07:30:00")
    expect(items[0]).toEqual({ value: "05:00:00", label: "05:00" })
    expect(items.at(-1)).toEqual({ value: "20:00:00", label: "20:00" })
    expect(items).toHaveLength(31)
    // A time set another way stays in the list.
    expect(digestTimeItems("08:15:00").map((item) => item.label)).toContain(
      "08:15",
    )
  })
})
