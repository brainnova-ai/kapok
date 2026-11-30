import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { ProjectRead, UserRef } from "@/api/generated/model"

import { ProjectOwners } from "./ProjectOwners"

const anna = vi.hoisted(
  (): UserRef => ({ id: "anna", name: "Anna", avatar_url: null }),
)
vi.mock("@/api/generated/users/users", () => ({
  useListUsers: () => ({ data: [anna] }),
}))

function renderOwners(owners: UserRef[]) {
  const project = { id: "p1", key: "WEB", owners } as unknown as ProjectRead
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectOwners project={project} />
    </QueryClientProvider>,
  )
}

describe("ProjectOwners", () => {
  it("shows the owners' avatars, with a button to change them", () => {
    renderOwners([anna])
    expect(screen.getByLabelText("Verantwortliche ändern")).toContainElement(
      screen.getByLabelText("Zugewiesen an Anna"),
    )
  })

  it("offers to set someone when nobody is responsible", () => {
    renderOwners([])
    expect(screen.getByLabelText("Verantwortliche ändern")).toHaveTextContent(
      "Verantwortliche festlegen",
    )
  })
})
