import i18n from "i18next"
import { describe, expect, it } from "vitest"

import type { ActivityRead, CommentRead, UserRead } from "@/api/generated/model"

import { matchUsers } from "./CommentEditor"
import { activityText, buildTimeline } from "./timeline"

const anna = { id: "u-anna", name: "Anna", avatar_url: null }
const ben = { id: "u-ben", name: "Ben", avatar_url: null }

function event(fields: Partial<ActivityRead>): ActivityRead {
  return {
    id: crypto.randomUUID(),
    task_id: "t1",
    actor: anna,
    kind: "created",
    old_value: null,
    new_value: null,
    via: null,
    created_at: "2026-09-26T10:00:00Z",
    ...fields,
  }
}

function comment(fields: Partial<CommentRead>): CommentRead {
  return {
    id: crypto.randomUUID(),
    project: {
      id: "p1",
      key: "WEB",
      name: "Website",
      color: "teal",
      is_template: false,
    },
    task: null,
    author: ben,
    body_md: "Hi",
    reply_to: null,
    edited_at: null,
    archived_at: null,
    created_at: "2026-09-26T10:00:00Z",
    reactions: [],
    ...fields,
  }
}

describe("buildTimeline", () => {
  it("interleaves comments and activity by time", () => {
    const items = buildTimeline(
      [comment({ id: "c1", created_at: "2026-09-26T10:05:00Z" })],
      [
        event({ id: "e1", created_at: "2026-09-26T10:00:00Z" }),
        event({
          id: "e2",
          kind: "archived",
          created_at: "2026-09-26T10:10:00Z",
        }),
      ],
    )
    expect(items.map((item) => item.id)).toEqual(["e1", "c1", "e2"])
  })

  it("names changes made through Claude and keeps them apart", () => {
    const viaClaude = event({
      kind: "title",
      old_value: "B",
      new_value: "C",
      via: "claude",
      created_at: "2026-09-26T10:05:00Z",
    })
    const items = buildTimeline(
      [],
      [event({ kind: "title", old_value: "A", new_value: "B" }), viaClaude],
    )
    expect(items).toHaveLength(2)
    const t = i18n.getFixedT("en")
    expect(activityText(t, viaClaude, "en")).toContain("Anna (via Claude)")
  })

  it("merges quick successive changes by the same person", () => {
    const [merged, ...rest] = buildTimeline(
      [],
      [
        event({ kind: "title", old_value: "A", new_value: "B" }),
        event({
          id: "last",
          kind: "title",
          old_value: "B",
          new_value: "C",
          created_at: "2026-09-26T10:05:00Z",
        }),
      ],
    )
    expect(rest).toEqual([])
    expect(merged).toMatchObject({
      id: "last",
      event: { old_value: "A", new_value: "C" },
    })
  })

  it("drops a change that was undone right away", () => {
    const items = buildTimeline(
      [],
      [
        event({ kind: "status", old_value: "not_started", new_value: "done" }),
        event({
          kind: "status",
          old_value: "done",
          new_value: "not_started",
          created_at: "2026-09-26T10:01:00Z",
        }),
      ],
    )
    expect(items).toEqual([])
  })

  it("keeps changes apart across people, comments and time", () => {
    const title = (fields: Partial<ActivityRead>) =>
      event({ kind: "title", old_value: "A", new_value: "B", ...fields })
    const items = buildTimeline(
      [comment({ created_at: "2026-09-26T10:01:30Z" })],
      [
        title({}),
        title({ actor: ben, created_at: "2026-09-26T10:01:00Z" }),
        title({ actor: ben, created_at: "2026-09-26T10:02:00Z" }),
        title({ actor: ben, created_at: "2026-09-26T11:00:00Z" }),
      ],
    )
    expect(items.map((item) => item.type)).toEqual([
      "activity",
      "activity",
      "comment",
      "activity",
      "activity",
    ])
  })
})

describe("activityText", () => {
  const t = i18n.getFixedT("en")

  it("describes status changes with their labels", () => {
    const text = activityText(
      t,
      event({ kind: "status", old_value: "not_started", new_value: "done" }),
      "en",
    )
    expect(text).toBe("Anna changed the status from Not started to Done")
  })

  it("names the category by the name it had then", () => {
    expect(
      activityText(
        t,
        event({ kind: "category", old_value: null, new_value: "Sales" }),
        "en",
      ),
    ).toBe("Anna set the category to Sales")
    expect(
      activityText(
        t,
        event({ kind: "category", old_value: "Sales", new_value: null }),
        "en",
      ),
    ).toBe("Anna removed the category")
  })

  it("marks tasks taken over from another tool", () => {
    expect(
      activityText(t, event({ kind: "created", new_value: "import" }), "en"),
    ).toBe("Anna created the task (imported)")
  })

  it("lists who was assigned and unassigned", () => {
    const carla = { id: "u-carla", name: "Carla" }
    const text = activityText(
      t,
      event({
        kind: "assignees",
        old_value: [{ id: ben.id, name: ben.name }],
        new_value: [{ id: anna.id, name: anna.name }, carla],
      }),
      "en",
    )
    expect(text).toBe("Anna assigned Anna and Carla and unassigned Ben")
  })

  it("names blockers by their keys", () => {
    const blocker = (n: number) => ({
      id: `t${n}`,
      key: `WEB-${n}`,
      title: `Task ${n}`,
    })
    const text = activityText(
      t,
      event({
        kind: "blockers",
        old_value: [blocker(1)],
        new_value: [blocker(2), blocker(3)],
      }),
      "en",
    )
    expect(text).toBe(
      "Anna added WEB-2 and WEB-3 as blockers and removed WEB-1",
    )
  })

  it("describes a new repetition and its end", () => {
    const text = (from: string | null, to: string | null) =>
      activityText(
        t,
        event({ kind: "repeat", old_value: from, new_value: to }),
        "en",
      )
    expect(text(null, "monthly")).toBe("Anna set the task to repeat monthly")
    expect(text("weekly", null)).toBe("Anna stopped the repetition")
    const created = activityText(
      t,
      event({ kind: "created", new_value: "repeat" }),
      "en",
    )
    expect(created).toBe("Created automatically (repeating task)")
  })

  it("names one or several removed blockers", () => {
    const blocker = (n: number) => ({
      id: `t${n}`,
      key: `WEB-${n}`,
      title: `Task ${n}`,
    })
    const removed = (...numbers: number[]) =>
      activityText(
        t,
        event({
          kind: "blockers",
          old_value: numbers.map(blocker),
          new_value: [],
        }),
        "en",
      )
    expect(removed(1)).toBe("Anna removed the blocker WEB-1")
    expect(removed(1, 2)).toBe("Anna removed the blockers WEB-1 and WEB-2")
  })

  it("formats dates the German way", () => {
    const text = activityText(
      t,
      event({ kind: "due_date", new_value: "2026-10-01" }),
      "en",
    )
    expect(text).toBe("Anna set the due date to 01.10.2026")
  })

  it("says where a task moved", () => {
    const place = (
      key: string,
      project: string,
      parentKey = "",
      parentTitle = "",
    ) => [{ key, project, parent_key: parentKey, parent_title: parentTitle }]
    const moved = (from: unknown, to: unknown) =>
      activityText(
        t,
        event({
          kind: "moved",
          old_value: from as ActivityRead["old_value"],
          new_value: to as ActivityRead["new_value"],
        }),
        "en",
      )
    const before = place("WEB-4", "Website", "WEB-1", "Design")

    expect(moved(before, place("WEB-4", "Website", "WEB-2", "Build"))).toBe(
      "Anna moved the task under WEB-2 Build",
    )
    expect(moved(before, place("WEB-4", "Website"))).toBe(
      "Anna made the task a task of its own",
    )
    expect(moved(before, place("APP-3", "App"))).toBe(
      "Anna moved the task from Website to App (was WEB-4)",
    )
    expect(moved(before, place("APP-3", "App", "APP-1", "Brand"))).toBe(
      "Anna moved the task from Website to App, under APP-1 Brand (was WEB-4)",
    )
  })
})

describe("matchUsers", () => {
  const users = [
    { id: "1", name: "Jürgen Müller", email: "jm@example.com" },
    { id: "2", name: "Anna Schmidt", email: "anna@example.com" },
  ] as UserRead[]

  it("matches names without accents and emails", () => {
    expect(matchUsers(users, "mull").map((user) => user.id)).toEqual(["1"])
    expect(matchUsers(users, "ANNA@").map((user) => user.id)).toEqual(["2"])
    expect(matchUsers(users, "")).toHaveLength(2)
  })
})
