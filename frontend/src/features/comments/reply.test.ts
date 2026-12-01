import { describe, expect, it } from "vitest"

import { quoteText } from "./reply"

describe("quoteText", () => {
  it("turns markdown into one plain line", () => {
    expect(
      quoteText(
        '**Hallo** [@ id="1" label="Anna"],\n\n- schau mal [hier](https://x.de)\n- ![Skizze.png](/api/files/1)',
      ),
    ).toBe("Hallo @Anna, schau mal hier Skizze.png")
  })

  it("cuts long texts at a word", () => {
    expect(quoteText("eins zwei drei vier", 12)).toBe("eins zwei…")
  })
})
