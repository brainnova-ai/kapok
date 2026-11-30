import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { ProjectNoteRead, ProjectRead } from "@/api/generated/model"

import { ProjectNotes } from "./ProjectNotes"

const mocks = vi.hoisted(() => ({
  notes: [] as ProjectNoteRead[],
  create: vi.fn(),
  update: vi.fn(),
}))
vi.mock("@/api/generated/project-notes/project-notes", () => ({
  getListProjectNotesQueryKey: (params: object) => [
    "/api/project-notes",
    params,
  ],
  useListProjectNotes: () => ({ data: mocks.notes }),
  useCreateProjectNote: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateProjectNote: () => ({ mutateAsync: mocks.update, isPending: false }),
}))
// The editor (tiptap) isn't what's tested here: a plain text area stands in.
vi.mock("@/components/MarkdownEditor", () => ({
  MarkdownEditor: ({
    value,
    "aria-label": label,
  }: {
    value: string
    "aria-label"?: string
  }) => <textarea aria-label={label} defaultValue={value} />,
}))

const project = { id: "p1" } as ProjectRead

function note(fields: Partial<ProjectNoteRead>): ProjectNoteRead {
  return {
    id: crypto.randomUUID(),
    project_id: "p1",
    title: "",
    body_md: "",
    created_by: { id: "u1", name: "Anna", avatar_url: null },
    pinned: false,
    archived_at: null,
    created_at: "2026-11-18T09:00:00Z",
    updated_at: "2026-11-18T09:00:00Z",
    ...fields,
  }
}

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectNotes project={project} />
    </QueryClientProvider>,
  )
}

describe("ProjectNotes", () => {
  it("shows each note with its title, author and date", () => {
    mocks.notes = [
      note({ title: "Zugänge", pinned: true, body_md: "Drive" }),
      note({ title: "", created_by: null, created_at: "2026-10-16T09:00:00Z" }),
    ]
    show()
    expect(
      screen.getAllByRole("article").map((a) => a.getAttribute("aria-label")),
    ).toEqual(["Zugänge", "Ohne Titel"])
    expect(screen.getByText("Anna · 18.11.2026")).toBeInTheDocument()
    expect(screen.getByText("Übernommen · 16.10.2026")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "„Zugänge“ nicht mehr anheften" }),
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("adds a note and saves a changed title", async () => {
    const existing = note({ title: "Alt" })
    mocks.notes = [existing]
    mocks.create.mockResolvedValue(note({ title: "" }))
    show()
    fireEvent.click(screen.getByRole("button", { name: "Neue Notiz" }))
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith({
        data: { project_id: "p1" },
      }),
    )

    const title = screen.getAllByRole("textbox", { name: "Titel der Notiz" })[0]
    if (!title) throw new Error("no title")
    fireEvent.change(title, { target: { value: " Neu " } })
    fireEvent.blur(title)
    expect(mocks.update).toHaveBeenCalledWith({
      noteId: existing.id,
      data: { title: "Neu" },
    })
  })

  it("says so when there are none", () => {
    mocks.notes = []
    show()
    expect(screen.getByText(/Noch keine Notizen/)).toBeInTheDocument()
  })
})
