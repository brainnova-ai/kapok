import { render, screen } from "@testing-library/react"
import i18n from "i18next"
import { describe, expect, it, vi } from "vitest"

import type { GithubLinkRead, TaskRead } from "@/api/generated/model"

import { githubFormSchema } from "./GithubDialog"
import { GithubLinks } from "./GithubLinks"

const links = vi.hoisted(() => ({ data: [] as GithubLinkRead[] }))
vi.mock("@/api/generated/github/github", () => ({
  useListGithubLinks: () => links,
}))

const task = { id: "t1" } as TaskRead

function link(fields: Partial<GithubLinkRead>): GithubLinkRead {
  return {
    id: crypto.randomUUID(),
    kind: "pull_request",
    repo: "acme/website",
    ref: "7",
    title: "Hero section",
    url: "https://github.com/acme/website/pull/7",
    state: "open",
    author: "octocat",
    happened_at: "2026-11-17T10:00:00Z",
    ...fields,
  }
}

describe("GithubLinks", () => {
  it("shows nothing without links", () => {
    links.data = []
    const { container } = render(<GithubLinks task={task} />)
    expect(container).toBeEmptyDOMElement()
  })

  it("lists pull requests with their state, branches and commits", () => {
    links.data = [
      link({ state: "merged" }),
      link({
        kind: "branch",
        ref: "feat/web-1",
        title: "feat/web-1",
        state: null,
      }),
      link({
        kind: "commit",
        ref: "a1b2c3d4e5",
        title: "feat: hero",
        state: null,
      }),
    ]
    render(<GithubLinks task={task} />)
    expect(screen.getByRole("heading", { name: "GitHub" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Hero section" })).toHaveAttribute(
      "href",
      "https://github.com/acme/website/pull/7",
    )
    expect(screen.getByText("Gemergt")).toBeInTheDocument()
    expect(screen.getByText(/acme\/website#7 · octocat/)).toBeInTheDocument()
    expect(screen.getByText(/acme\/website · a1b2c3d ·/)).toBeInTheDocument()
    expect(screen.getAllByRole("listitem")).toHaveLength(3)
  })
})

describe("githubFormSchema", () => {
  const schema = githubFormSchema(i18n.t)
  it("takes a GitHub name or nothing", () => {
    expect(schema.safeParse({ login: "octo-cat" }).success).toBe(true)
    expect(schema.safeParse({ login: "" }).success).toBe(true)
    expect(schema.safeParse({ login: "-octo" }).success).toBe(false)
    expect(schema.safeParse({ login: "octo--cat" }).success).toBe(false)
    expect(schema.safeParse({ login: "a".repeat(40) }).success).toBe(false)
  })
})
