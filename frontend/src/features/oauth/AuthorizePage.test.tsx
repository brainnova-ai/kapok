import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/api/fetcher"

import { AuthorizePage, type AuthorizeSearch } from "./AuthorizePage"

const check = vi.hoisted(() => ({ current: undefined as unknown }))
const decide = vi.hoisted(() => vi.fn())

vi.mock("@/api/generated/oauth/oauth", () => ({
  useCheckAuthorizationRequest: () => check.current,
  useDecideAuthorization: () => ({
    mutateAsync: decide,
    isPending: false,
    isError: false,
  }),
}))
vi.mock("@/api/generated/users/users", () => ({
  useGetMe: () => ({ data: { name: "Anna Schmidt" } }),
}))

const REQUEST = {
  client_id: "kapok_abc",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  response_type: "code",
  code_challenge: "x".repeat(43),
  code_challenge_method: "S256",
  state: "xyz",
  resource: "https://kapok.example.com/api/mcp",
}

function renderPage(search: AuthorizeSearch = REQUEST) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthorizePage search={search} />
    </QueryClientProvider>,
  )
}

describe("AuthorizePage", () => {
  const assign = vi.fn()

  beforeEach(() => {
    decide.mockReset()
    assign.mockReset()
    vi.stubGlobal("location", { ...window.location, assign })
    check.current = {
      isPending: false,
      isError: false,
      data: { client_name: "Claude", redirect_host: "claude.ai" },
    }
  })
  afterEach(() => vi.unstubAllGlobals())

  it("says who asks, and goes back to Claude with the answer", async () => {
    decide.mockResolvedValue({
      redirect_to: "https://claude.ai/api/mcp/auth_callback?code=c&state=xyz",
    })
    renderPage()

    expect(
      screen.getByText(
        "Claude möchte auf kapok zugreifen, als Anna Schmidt. Claude darf dann:",
      ),
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Erlauben" }))

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://claude.ai/api/mcp/auth_callback?code=c&state=xyz",
      ),
    )
    expect(decide).toHaveBeenCalledWith({ data: { ...REQUEST, allow: true } })
  })

  it("refuses too", async () => {
    decide.mockResolvedValue({ redirect_to: "https://claude.ai/cb?error=x" })
    renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Ablehnen" }))
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith({
        data: { ...REQUEST, allow: false },
      }),
    )
  })

  it("sends nobody anywhere for a request it can't trust", () => {
    check.current = {
      isPending: false,
      isError: true,
      error: new ApiError(422, { detail: { code: "oauth_redirect_invalid" } }),
    }
    renderPage()
    expect(
      screen.getByText(/an eine Adresse schicken, die nicht zu Claude gehört/),
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Erlauben" })).toBeNull()
  })

  it("explains an incomplete request", () => {
    renderPage({ client_id: "kapok_abc" })
    expect(screen.getByText(/unvollständig oder ungültig/)).toBeVisible()
  })
})
