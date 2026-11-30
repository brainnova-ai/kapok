import { describe, expect, it } from "vitest"

import { nextSort, parseSort, sortBy } from "./sorting"

describe("sorting", () => {
  it("goes up, down, then back to the table's own order", () => {
    const up = nextSort(null, "title")
    expect(up).toEqual({ key: "title", direction: "asc" })
    const down = nextSort(up, "title")
    expect(down).toEqual({ key: "title", direction: "desc" })
    expect(nextSort(down, "title")).toBeNull()
    expect(nextSort(down, "due")).toEqual({ key: "due", direction: "asc" })
  })

  it("sorts texts as people read them, empty values last", () => {
    const rows = [
      { name: "Projekt 10" },
      { name: null },
      { name: "projekt 2" },
      { name: "Äpfel" },
    ]
    const names = (sort: Parameters<typeof sortBy>[1]) =>
      sortBy(rows, sort, (row) => row.name).map((row) => row.name)
    expect(names({ key: "name", direction: "asc" })).toEqual([
      "Äpfel",
      "projekt 2",
      "Projekt 10",
      null,
    ])
    expect(names({ key: "name", direction: "desc" })).toEqual([
      "Projekt 10",
      "projekt 2",
      "Äpfel",
      null,
    ])
    expect(names(null)).toEqual(rows.map((row) => row.name))
  })

  it("only reads back sorts it knows", () => {
    const parse = parseSort(["title", "due"] as const)
    expect(parse({ key: "due", direction: "desc" })).toEqual({
      key: "due",
      direction: "desc",
    })
    expect(parse({ key: "other", direction: "asc" })).toBeUndefined()
    expect(parse(null)).toBeNull()
  })
})
