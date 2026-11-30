import { afterEach, describe, expect, it } from "vitest"

import i18n, { setLanguage } from "@/i18n"

describe("i18n", () => {
  afterEach(async () => {
    await setLanguage("de")
  })

  it("is German by default and switches to English", async () => {
    expect(i18n.t("nav.myWork")).toBe("Meine Arbeit")
    expect(document.documentElement.lang).toBe("de")

    await setLanguage("en")

    expect(i18n.t("nav.myWork")).toBe("My work")
    expect(document.documentElement.lang).toBe("en")
  })
})
