import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { Instance } from "@/lib/instance"

import { SignInPage, signInHref } from "./SignInPage"

const instance = vi.hoisted(() => ({
  current: {
    signInDomain: "example.com",
    mailSender: null,
    sourceUrl: null,
    jourFixe: false,
  } as Instance,
}))
vi.mock("@/lib/instance", () => ({ useInstance: () => instance.current }))

function at(url: string): Location {
  return new URL(url, "https://kapok.example.com") as unknown as Location
}

describe("signInHref", () => {
  it("comes back to the page, without a previous attempt's error", () => {
    expect(
      signInHref(at("/tasks/WEB-1?tab=time&sign_in_error=auth_failed#c1")),
    ).toBe(
      `/api/auth/login?next=${encodeURIComponent("/tasks/WEB-1?tab=time#c1")}`,
    )
    expect(signInHref(at("/?sign_in_error=auth_failed"))).toBe(
      "/api/auth/login?next=%2F",
    )
  })
})

describe("SignInPage", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/")
    instance.current = {
      signInDomain: "example.com",
      mailSender: null,
      sourceUrl: null,
      jourFixe: false,
    }
  })

  it("links to Google", () => {
    render(<SignInPage />)
    expect(
      screen.getByRole("link", { name: "Mit Google anmelden" }),
    ).toHaveAttribute("href", "/api/auth/login?next=%2F")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("names the team's Google domain", () => {
    render(<SignInPage />)
    expect(
      screen.getByText("Mit deinem Google-Konto von example.com."),
    ).toBeVisible()
  })

  it("does without a domain", () => {
    instance.current = {
      signInDomain: null,
      mailSender: null,
      sourceUrl: null,
      jourFixe: false,
    }
    render(<SignInPage />)
    expect(screen.getByText("Mit deinem Google-Konto.")).toBeVisible()
  })

  it("says why the last sign-in didn't work", () => {
    window.history.replaceState(null, "", "/?sign_in_error=auth_unknown_user")
    render(<SignInPage />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Für dieses Konto gibt es hier keinen Zugang. Ein Admin kann dich hinzufügen.",
    )
  })
})
