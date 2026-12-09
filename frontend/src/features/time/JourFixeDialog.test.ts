import { describe, expect, it } from "vitest"

import type { TaskRead } from "@/api/generated/model"

import { jourFixeRows, jourFixeSplit } from "./JourFixeDialog"

const task = (
  id: string,
  key: string,
  project: string,
  title = "Jour fixe",
  parent: string | null = null,
) =>
  ({
    id,
    key,
    title,
    project: { id: project, name: project },
    parent: parent ? { id: `p${id}`, key: "X-1", title: parent } : null,
  }) as TaskRead

describe("jour fixe", () => {
  it("offers a project's newest retainer and its own jour fixe", () => {
    const customers: Record<string, string> = {
      Website: "ACME",
      Globex: "Globex",
      Initech: "Initech",
    }
    const rows = jourFixeRows(
      [
        task("1", "WEB-1", "Website"),
        task("2", "GLO-2", "Globex"),
        task("3", "GLO-9", "Globex", "Jour fixe", "Retainer Oktober"),
        task("4", "GLO-12", "Globex", "Jour fixe", "Retainer November"),
        task("5", "INI-3", "Initech"),
        task("6", "INI-8", "Initech", "Tasks ongoing 07.09"),
      ],
      (project) => customers[project] ?? null,
    )
    expect(rows.map((row) => [row.label, row.task.key])).toEqual([
      ["ACME › Website", "WEB-1"],
      ["Globex", "GLO-2"],
      ["Globex › Retainer November", "GLO-12"],
      ["Initech", "INI-3"],
      ["Initech › Tasks ongoing 07.09", "INI-8"],
    ])
  })

  it("adds up the shares and says what's left or too much", () => {
    expect(jourFixeSplit(30, [10, null, 10])).toEqual({
      split: 20,
      rest: 10,
      over: false,
    })
    expect(jourFixeSplit(30, [20, 15])).toEqual({
      split: 35,
      rest: -5,
      over: true,
    })
    expect(jourFixeSplit(null, [])).toEqual({ split: 0, rest: 0, over: false })
  })
})
