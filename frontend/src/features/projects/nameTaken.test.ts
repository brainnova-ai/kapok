import type { AnyFieldLikeMetaBase } from "@tanstack/react-form"
import { describe, expect, it } from "vitest"

import { ApiError } from "@/api/fetcher"

import { showNameTaken } from "./nameTaken"

function fakeForm() {
  const metas: AnyFieldLikeMetaBase[] = []
  const form = {
    setFieldMeta: (
      _field: "name",
      updater: (meta: AnyFieldLikeMetaBase) => AnyFieldLikeMetaBase,
    ) => {
      metas.push(updater({ errorMap: {} } as AnyFieldLikeMetaBase))
    },
  }
  return { form, metas }
}

const apiError = (code: string) => new ApiError(409, { detail: { code } })

describe("showNameTaken", () => {
  it("puts a taken project or template name on the name field", () => {
    for (const code of ["project_name_taken", "template_name_taken"]) {
      const { form, metas } = fakeForm()
      expect(showNameTaken(form, apiError(code), "Name vergeben")).toBe(true)
      expect(metas.map((meta) => meta.errorMap.onSubmit)).toEqual([
        { message: "Name vergeben" },
      ])
    }
  })

  it("leaves other errors to the caller", () => {
    const { form, metas } = fakeForm()
    expect(showNameTaken(form, apiError("template_invalid"), "x")).toBe(false)
    expect(showNameTaken(form, new Error("network"), "x")).toBe(false)
    expect(metas).toEqual([])
  })
})
