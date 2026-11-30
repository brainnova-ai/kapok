import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { FeedbackButton } from "./FeedbackButton"

const create = vi.hoisted(() => vi.fn())
const toastSuccess = vi.hoisted(() => vi.fn())
const capture = vi.hoisted(() => vi.fn())
const upload = vi.hoisted(() => vi.fn())

vi.mock("@/api/generated/feedback/feedback", () => ({
  useCreateFeedback: () => ({ mutateAsync: create, isPending: false }),
  getListFeedbackQueryKey: () => ["/api/feedback"],
}))
vi.mock("@/api/generated/files/files", () => ({
  useUploadFile: () => ({ mutateAsync: upload, isPending: false }),
}))
vi.mock("./screenshot", () => ({ captureFeedback: capture }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: vi.fn() },
}))

function renderWithPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedbackButton />
      <div id="app-content">
        <h1>Kunden</h1>
        <table>
          <thead>
            <tr>
              <th>Name</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <button type="button" onClick={rowAction}>
                  Globex
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </QueryClientProvider>,
  )
}
const rowAction = vi.fn()

function sentDescription(): string {
  const [call] = create.mock.calls as [{ data: { description_md: string } }][]
  return call?.[0].data.description_md ?? ""
}

describe("FeedbackButton", () => {
  beforeEach(() => {
    create.mockReset()
    rowAction.mockReset()
    toastSuccess.mockReset()
    capture.mockReset()
    capture.mockResolvedValue(new Blob(["png"], { type: "image/png" }))
    upload.mockReset()
    upload.mockResolvedValue({ url: "/api/files/shot" })
    window.history.replaceState(null, "", "/customers?archived=1")
  })

  it("picks the area clicked, without using it, and sends feedback on it", async () => {
    create.mockResolvedValue({ task: { key: "KF-3" } })
    renderWithPage()

    fireEvent.click(
      screen.getByRole("button", { name: "Feedback zu kapok geben" }),
    )
    expect(screen.getByText("Wähle einen Bereich")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Globex" }))

    expect(rowAction).not.toHaveBeenCalled()
    // The picture is of the picked row.
    expect(capture).toHaveBeenCalledWith(expect.any(HTMLTableRowElement))
    const dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByText(/Zeile „Globex“ auf der Seite Kunden/),
    ).toBeVisible()
    fireEvent.click(within(dialog).getByRole("button", { name: "Frage" }))
    fireEvent.change(
      within(dialog).getByLabelText("Was ist dir aufgefallen?"),
      {
        target: { value: "Wofür ist das?" },
      },
    )
    fireEvent.click(within(dialog).getByRole("button", { name: "Senden" }))

    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(upload).toHaveBeenCalledTimes(1)
    expect(sentDescription()).toContain("![Screenshot](/api/files/shot)")
    expect(create.mock.calls[0]?.[0]).toEqual({
      data: {
        kind: "question",
        title: "Frage: Wofür ist das?",
        description_md: expect.stringContaining(
          "zu Zeile „Globex“ auf der Seite Kunden (`/customers?archived=1`)",
        ) as string,
        page_path: "/customers?archived=1",
        element_key: null,
        element_label: "Zeile „Globex“",
      },
    })
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(
        "Danke! Daraus ist die Aufgabe KF-3 geworden.",
        expect.anything(),
      ),
    )
  })

  it("gives general feedback on the page, the screenshot left out if unticked", async () => {
    create.mockResolvedValue({ task: { key: "KF-4" } })
    renderWithPage()

    fireEvent.click(
      screen.getByRole("button", { name: "Feedback zu kapok geben" }),
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Allgemeines Feedback" }),
    )

    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText(/Zur Seite Kunden/)).toBeVisible()
    expect(capture).toHaveBeenCalledWith(null)
    fireEvent.click(
      await within(dialog).findByRole("checkbox", {
        name: "Screenshot mitschicken",
      }),
    )
    fireEvent.change(
      within(dialog).getByLabelText("Was ist dir aufgefallen?"),
      { target: { value: "Gut so." } },
    )
    fireEvent.click(within(dialog).getByRole("button", { name: "Senden" }))

    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(upload).not.toHaveBeenCalled()
    expect(sentDescription()).not.toContain("![")
  })

  it("outlines the area under the pointer, or the whole page outside any", () => {
    renderWithPage()

    fireEvent.click(
      screen.getByRole("button", { name: "Feedback zu kapok geben" }),
    )
    fireEvent.mouseMove(screen.getByRole("button", { name: "Globex" }))
    expect(screen.getByText("Zeile „Globex“")).toBeInTheDocument()
    fireEvent.mouseMove(screen.getByRole("heading", { name: "Kunden" }))
    expect(screen.getByText("Ganze Seite")).toBeInTheDocument()
  })

  it("stops picking on Escape, and the page works again", () => {
    renderWithPage()

    fireEvent.click(
      screen.getByRole("button", { name: "Feedback zu kapok geben" }),
    )
    fireEvent.keyDown(document, { key: "Escape" })

    expect(screen.queryByText("Wähle einen Bereich")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Globex" }))
    expect(rowAction).toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("asks for a text before sending", async () => {
    renderWithPage()

    fireEvent.click(
      screen.getByRole("button", { name: "Feedback zu kapok geben" }),
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Allgemeines Feedback" }),
    )
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(within(dialog).getByRole("button", { name: "Senden" }))

    expect(
      await within(dialog).findByText("Schreib kurz, worum es geht."),
    ).toBeVisible()
    expect(create).not.toHaveBeenCalled()
  })
})
