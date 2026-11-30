import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { ProjectRead } from "@/api/generated/model"

import { ProjectGithubRepos } from "./ProjectGithubRepos"

const update = vi.hoisted(() => vi.fn())
vi.mock("@/api/generated/projects/projects", () => ({
  getGetProjectByKeyQueryKey: (key: string) => ["/api/projects/by-key", key],
  getListProjectsQueryKey: () => ["/api/projects"],
  useUpdateProject: () => ({ mutateAsync: update, isPending: false }),
}))

const project = {
  id: "p1",
  key: "WEB",
  is_template: false,
  archived_at: null,
  github_repos: ["acme/website"],
} as unknown as ProjectRead

function show(shown: ProjectRead = project) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectGithubRepos project={shown} />
    </QueryClientProvider>,
  )
}

describe("ProjectGithubRepos", () => {
  it("lists the repos as links and connects another", async () => {
    update.mockReset()
    show()
    expect(screen.getByRole("link", { name: "acme/website" })).toHaveAttribute(
      "href",
      "https://github.com/acme/website",
    )
    fireEvent.click(screen.getByRole("button", { name: "Repo verbinden" }))
    const input = screen.getByRole("textbox", { name: "GitHub-Repo" })
    fireEvent.change(input, { target: { value: "nope" } })
    fireEvent.click(screen.getByRole("button", { name: "Verbinden" }))
    expect(
      await screen.findByText(
        "Bitte als „Organisation/Repo“ angeben, höchstens 20.",
      ),
    ).toBeInTheDocument()
    expect(update).not.toHaveBeenCalled()

    fireEvent.change(input, {
      target: { value: "https://github.com/Acme/App.git" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Verbinden" }))
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        projectId: "p1",
        data: { github_repos: ["acme/website", "acme/app"] },
      }),
    )
  })

  it("disconnects one", () => {
    update.mockReset()
    show()
    fireEvent.click(
      screen.getByRole("button", { name: "acme/website trennen" }),
    )
    expect(update).toHaveBeenCalledWith({
      projectId: "p1",
      data: { github_repos: [] },
    })
  })

  it("shows no buttons for an archived project", () => {
    show({ ...project, archived_at: "2026-11-18T10:00:00Z" })
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByRole("link", { name: "acme/website" })).toBeVisible()
  })
})
