import { describe, expect, it } from "vitest"

import { reactionGroups } from "./reactions"

const reaction = (emoji: "thumbs_up" | "tada" | "joy", name: string) => ({
  emoji,
  user: { id: name, name, avatar_url: null },
})

describe("reactionGroups", () => {
  it("groups by emoji in the picker's order, with who reacted", () => {
    expect(
      reactionGroups([
        reaction("tada", "Anna"),
        reaction("thumbs_up", "Bob"),
        reaction("tada", "Chris"),
      ]),
    ).toEqual([
      { emoji: "thumbs_up", names: ["Bob"] },
      { emoji: "tada", names: ["Anna", "Chris"] },
    ])
  })
})
