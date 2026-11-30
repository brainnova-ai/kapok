import i18n from "i18next"
import { describe, expect, it } from "vitest"

import type { SavedViewRead, UserRead } from "@/api/generated/model"

import { filterSummary, matchingView, toFilters, toSearch } from "./views"

function view(name: string, filters: SavedViewRead["filters"]): SavedViewRead {
  return { id: name, page: "my_work", project: null, name, filters }
}

describe("toFilters / toSearch", () => {
  it("keeps only what's set, and the list layout is the default", () => {
    expect(
      toFilters({
        assignee: "me",
        status: undefined,
        due: "week",
        view: "list",
      }),
    ).toEqual({ assignee: "me", due: "week" })
    expect(toFilters({ view: "chat" })).toEqual({})
    expect(toFilters({ blocked: true, view: "board" })).toEqual({
      blocked: true,
      view: "board",
    })
    expect(toSearch({ status: "open", due: null, view: "board" })).toEqual({
      status: "open",
      view: "board",
    })
  })

  it("keeps the Gantt layout both ways", () => {
    expect(toFilters({ assignee: "me", view: "gantt" })).toEqual({
      assignee: "me",
      view: "gantt",
    })
    expect(toSearch({ due: "week", view: "gantt" })).toEqual({
      due: "week",
      view: "gantt",
    })
  })
})

describe("matchingView", () => {
  const views = [
    view("Offen", { status: "open" }),
    view("Board", { status: "open", view: "board" }),
    view("Alles", {}),
  ]

  it("finds the favorite with exactly the current filters", () => {
    expect(matchingView(views, { status: "open" })?.name).toBe("Offen")
    expect(matchingView(views, { status: "open", view: "list" })?.name).toBe(
      "Offen",
    )
    expect(matchingView(views, { view: "board", status: "open" })?.name).toBe(
      "Board",
    )
    expect(matchingView(views, {})?.name).toBe("Alles")
    expect(matchingView(views, { status: "open", due: "today" })).toBe(
      undefined,
    )
  })
})

describe("filterSummary", () => {
  const t = i18n.getFixedT("en")
  const lea = { id: "lea", name: "Lea" } as UserRead

  it("names the filters in a few words", () => {
    expect(
      filterSummary(t, { assignee: "lea", status: "open", view: "board" }, [
        lea,
      ]),
    ).toBe("Lea · Open · Board")
    expect(filterSummary(t, { due: "overdue", blocked: true }, [])).toBe(
      "Overdue · Blocked",
    )
    expect(filterSummary(t, { blocked: true, view: "gantt" }, [])).toBe(
      "Blocked · Gantt",
    )
    expect(filterSummary(t, {}, [])).toBe("No filters")
    // A person who's gone still shows the list is filtered by someone.
    expect(filterSummary(t, { assignee: "gone" }, [lea])).toBe("Unknown person")
  })
})
