import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { describe, expect, it, vi } from "vitest"

import { ApiError } from "@/api/fetcher"

import { CustomerLogoField } from "./CustomerLogoField"

const mocks = vi.hoisted(() => ({
  customer: {
    id: "c1",
    name: "ACME",
    website: "acme.de",
    logo_url: "/api/files/f1",
    logo_from_website: true,
  } as Record<string, unknown>,
  update: vi.fn(),
  refresh: vi.fn(),
  upload: vi.fn(),
}))
vi.mock("@/api/generated/customers/customers", () => ({
  getGetCustomerQueryKey: (id: string) => ["/api/customers", id],
  getListCustomersQueryKey: () => ["/api/customers"],
  useGetCustomer: () => ({ data: mocks.customer }),
  useUpdateCustomer: () => ({ mutateAsync: mocks.update, isPending: false }),
  useRefreshCustomerLogo: () => ({
    mutateAsync: mocks.refresh,
    isPending: false,
  }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/api/generated/files/files", () => ({
  useUploadFile: () => ({ mutateAsync: mocks.upload, isPending: false }),
}))
vi.mock("@/api/generated/projects/projects", () => ({
  getListProjectsQueryKey: () => ["/api/projects"],
}))

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CustomerLogoField customerId="c1" />
    </QueryClientProvider>,
  )
}

describe("CustomerLogoField", () => {
  it("shows the logo and fetches it again or removes it", async () => {
    show()
    expect(screen.getByRole("img", { name: "Logo von ACME" })).toHaveAttribute(
      "src",
      "/api/files/f1",
    )
    fireEvent.click(screen.getByRole("button", { name: "Neu von der Website" }))
    expect(mocks.refresh).toHaveBeenCalledWith({ customerId: "c1" })
    fireEvent.click(screen.getByRole("button", { name: "Entfernen" }))
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith({
        customerId: "c1",
        data: { logo_file_id: null },
      }),
    )
  })

  it("uploads an image and makes it the logo", async () => {
    mocks.upload.mockResolvedValue({ id: "f2", url: "/api/files/f2" })
    show()
    const input = document.querySelector<HTMLInputElement>("input[type=file]")
    if (!input) throw new Error("no file input")
    const file = new File(["png"], "logo.png", { type: "image/png" })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith({
        customerId: "c1",
        data: { logo_file_id: "f2" },
      }),
    )
    expect(mocks.upload).toHaveBeenCalledWith({ data: { file } })
  })

  it("says which images can be the logo when one can't", async () => {
    mocks.update.mockReset()
    mocks.upload.mockRejectedValue(
      new ApiError(415, { detail: { code: "file_type_unsupported" } }),
    )
    show()
    const input = document.querySelector<HTMLInputElement>("input[type=file]")
    if (!input) throw new Error("no file input")
    fireEvent.change(input, {
      target: { files: [new File(["<svg/>"], "logo.svg")] },
    })
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Als Logo gehen nur PNG, JPG, GIF oder WebP (kein SVG).",
      ),
    )
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
