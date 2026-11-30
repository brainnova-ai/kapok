import { afterEach, describe, expect, it, vi } from "vitest"

import { ApiError, apiFetch } from "./fetcher"

describe("apiFetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("returns the parsed JSON body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ status: "ok" })),
    )

    await expect(apiFetch("/api/health")).resolves.toEqual({ status: "ok" })
  })

  it("throws an ApiError with the backend's error code", async () => {
    const body = { detail: { code: "customer_name_taken" } }
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(body, { status: 409 })),
    )

    const error = await apiFetch("/api/customers").catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 409,
      code: "customer_name_taken",
      body,
    })
  })

  it("throws an ApiError without code for validation errors", async () => {
    const body = { detail: [{ loc: ["body", "name"], msg: "too short" }] }
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(body, { status: 422 })),
    )

    await expect(apiFetch("/api/customers")).rejects.toMatchObject({
      status: 422,
      code: undefined,
    })
  })

  it("reports an unreachable server as a network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    )

    await expect(apiFetch("/api/customers")).rejects.toMatchObject({
      status: 0,
      code: "network",
    })
  })

  it("handles empty responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    )

    await expect(apiFetch("/api/something")).resolves.toBeUndefined()
  })
})
