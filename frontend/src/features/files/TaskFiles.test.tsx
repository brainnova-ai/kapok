import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { AttachmentRead, TaskRead } from "@/api/generated/model"
import { currentPreview } from "@/components/imagePreviewStore"

import { TaskFiles } from "./TaskFiles"

const mocks = vi.hoisted(() => {
  const file = (
    id: string,
    name: string,
    content_type: string,
  ): AttachmentRead => ({
    id,
    name,
    content_type,
    size_bytes: 3_500_000,
    url: `/api/files/${id}`,
    link_url: null,
    task: { id: "t1", key: "WEB-1", title: "Angebot" },
    uploaded_by: { id: "anna", name: "Anna", avatar_url: null },
    created_at: "2026-11-11T09:00:00Z",
  })
  return {
    files: [
      file("f1", "Screenshot.png", "image/png"),
      file("f2", "Angebot.pdf", "application/pdf"),
      file("f3", "Zahlen.xlsx", "application/octet-stream"),
    ],
    upload: vi.fn(async () => ({})),
    update: vi.fn(async () => undefined),
  }
})
vi.mock("@/api/generated/files/files", () => ({
  getListAttachmentsQueryKey: () => ["/api/files"],
  useListAttachments: () => ({ data: mocks.files, isPending: false }),
  useUploadFile: () => ({ mutateAsync: mocks.upload }),
  useUpdateFile: () => ({ mutateAsync: mocks.update }),
}))

function renderFiles() {
  const task = { id: "t1", key: "WEB-1" } as unknown as TaskRead
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TaskFiles task={task} />
    </QueryClientProvider>,
  )
}

describe("TaskFiles", () => {
  it("lists the files: images open large, PDFs in a tab, the rest is saved", () => {
    renderFiles()
    expect(screen.getAllByText("3,3 MB")).toHaveLength(3)
    fireEvent.click(screen.getByRole("button", { name: "Screenshot.png" }))
    expect(currentPreview()).toEqual({
      src: "/api/files/f1",
      alt: "Screenshot.png",
    })
    expect(screen.getByRole("link", { name: "Angebot.pdf" })).toHaveAttribute(
      "target",
      "_blank",
    )
    expect(screen.getByRole("link", { name: "Zahlen.xlsx" })).toHaveAttribute(
      "href",
      "/api/files/f3?download=1",
    )
  })

  it("attaches dropped files to the task and archives one", async () => {
    renderFiles()
    const drop = new File(["a;b"], "Liste.csv", { type: "text/csv" })
    const section = screen.getByRole("heading", { name: /Dateien/ })
      .parentElement as HTMLElement
    fireEvent.drop(section, {
      dataTransfer: { files: [drop], types: ["Files"] },
    })
    await waitFor(() =>
      expect(mocks.upload).toHaveBeenCalledWith({
        data: { file: drop, task_id: "t1" },
      }),
    )

    fireEvent.click(
      screen.getAllByRole("button", {
        name: "Datei archivieren",
      })[0] as Element,
    )
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith({
        fileId: "f1",
        data: { archived: true },
      }),
    )
  })
})
