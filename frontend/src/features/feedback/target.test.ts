import { beforeEach, describe, expect, it } from "vitest"

import i18n from "@/i18n"

import {
  describeArea,
  feedbackArea,
  feedbackDescription,
  feedbackTitle,
} from "./target"

const t = i18n.getFixedT("de")

function page(html: string) {
  document.body.innerHTML = html
}
const el = (selector: string) => document.querySelector(selector) as Element

describe("picking an area", () => {
  beforeEach(() => {
    page(`
      <nav data-feedback="sidebar" aria-label="Hauptnavigation"><a id="nav-link">Team</a></nav>
      <div data-slot="card"><h2>Wochenansicht</h2><p id="in-card">8 h</p></div>
      <table>
        <thead><tr><th>Name</th><th>Satz</th><th>Status</th><th>Projekte</th></tr></thead>
        <tbody><tr><td> </td><td id="cell">Acme</td><td>Aktiv</td></tr></tbody>
      </table>
      <p id="loose">Text</p>
    `)
  })

  it("names a marked area by its key and label", () => {
    expect(describeArea(t, feedbackArea(el("#nav-link")))).toEqual({
      key: "sidebar",
      label: "Hauptnavigation",
    })
  })

  it("names a card by its heading", () => {
    expect(describeArea(t, feedbackArea(el("#in-card")))).toEqual({
      key: null,
      label: "Wochenansicht",
    })
  })

  it("names a table row by its first value", () => {
    expect(describeArea(t, feedbackArea(el("#cell"))).label).toBe(
      "Zeile „Acme“",
    )
  })

  it("names a table by its first columns", () => {
    expect(describeArea(t, feedbackArea(el("thead th"))).label).toBe(
      "Tabelle (Name, Satz, Status, …)",
    )
  })

  it("counts anything else as the page itself", () => {
    expect(feedbackArea(el("#loose"))).toBeNull()
    expect(describeArea(t, null)).toEqual({ key: null, label: null })
  })
})

describe("the task", () => {
  it("is titled with the kind and the first line, cut when long", () => {
    expect(feedbackTitle(t, "bug", "  Summe falsch\nDetails")).toBe(
      "Fehler: Summe falsch",
    )
    const long = feedbackTitle(t, "change", "x".repeat(150))
    expect(long).toHaveLength("Änderungswunsch: ".length + 100)
    expect(long.endsWith("…")).toBe(true)
  })

  it("describes the feedback and where it was given", () => {
    const target = {
      key: null,
      label: "Zeile „Acme“",
      page: "/customers",
      pageTitle: "Kunden",
    }
    expect(feedbackDescription(t, "question", " Warum? ", target)).toBe(
      "Warum?\n\n---\n\nFeedback (Frage) zu Zeile „Acme“ auf der Seite Kunden (`/customers`), über die Feedback-Funktion.",
    )
    expect(
      feedbackDescription(t, "praise", "Super", {
        ...target,
        label: null,
        pageTitle: null,
      }),
    ).toBe(
      "Super\n\n---\n\nFeedback (Gefällt mir) zur Seite `/customers`, über die Feedback-Funktion.",
    )
  })
})
