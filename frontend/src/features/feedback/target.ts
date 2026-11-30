import type { TFunction } from "i18next"

import type { FeedbackKind } from "@/api/generated/model"
import {
  createFeedbackBodyElementKeyOneMax as KEY_MAX,
  createFeedbackBodyElementLabelOneMax as LABEL_MAX,
  createFeedbackBodyPagePathMax as PATH_MAX,
} from "@/api/generated/zod/feedback/feedback.zod"

/** What feedback is about: an area of a page, or (key and label null) the page as a whole. */
export interface FeedbackTarget {
  key: string | null
  label: string | null
  /** The page's path with its query, e.g. "/timesheet?week=2026-W45". */
  page: string
  /** The page's heading, for the task's description. */
  pageTitle: string | null
  /** A picture of the area (or of the page), taken when it was picked. */
  screenshot?: Promise<Blob | null>
}

// Areas worth naming: marked ones first (data-feedback, with data-feedback-label), else the
// nearest table row, card, table, dialog or tab. Anything else counts as the page itself.
const AREAS = [
  "[data-feedback]",
  "[role=dialog]",
  "[role=alertdialog]",
  "tbody tr",
  "[data-slot=card]",
  "[role=tabpanel]",
  "table",
].join(",")
const HEADINGS = "h1, h2, h3, [data-slot=card-title], [data-slot=dialog-title]"
const COLUMNS_SHOWN = 3

/** The area under `element` someone points at, or null for the page itself. */
export function feedbackArea(element: Element | null): HTMLElement | null {
  return element?.closest<HTMLElement>(AREAS) ?? null
}

/** The area's key and the name people see: its label, aria-label or first heading; a
 *  table row by its first value, a table by its columns. */
export function describeArea(
  t: TFunction,
  area: HTMLElement | null,
): { key: string | null; label: string | null } {
  if (!area) return { key: null, label: null }
  const label =
    area.dataset.feedbackLabel ??
    area.getAttribute("aria-label") ??
    area.querySelector(HEADINGS)?.textContent ??
    unnamedLabel(t, area)
  return {
    key: clip(area.dataset.feedback ?? null, KEY_MAX),
    label: clip(label ? squash(label) || null : null, LABEL_MAX),
  }
}

function unnamedLabel(t: TFunction, area: HTMLElement): string | null {
  if (area instanceof HTMLTableRowElement) {
    const name = [...area.cells]
      .map((cell) => squash(cell.textContent ?? ""))
      .find(Boolean)
    return name ? t("feedback.areas.row", { name }) : null
  }
  if (area instanceof HTMLTableElement) {
    const columns = [...area.querySelectorAll("thead th")]
      .map((th) => squash(th.textContent ?? ""))
      .filter(Boolean)
    if (columns.length === 0) return null
    const shown = columns.slice(0, COLUMNS_SHOWN).join(", ")
    return t("feedback.areas.table", {
      columns: columns.length > COLUMNS_SHOWN ? `${shown}, …` : shown,
    })
  }
  return null
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/** The current page: path with query, and its main heading. */
export function currentPage(): Pick<FeedbackTarget, "page" | "pageTitle"> {
  const { pathname, search } = window.location
  const heading = document
    .querySelector("#app-content h1")
    ?.textContent?.replace(/\s+/g, " ")
    .trim()
  return {
    page: clip(`${pathname}${search}`, PATH_MAX) ?? "/",
    pageTitle: heading || null,
  }
}

const TITLE_SUMMARY_MAX = 100

/** The task's title: the kind, then the feedback's first line. */
export function feedbackTitle(
  t: TFunction,
  kind: FeedbackKind,
  text: string,
): string {
  const firstLine = text.trim().split("\n")[0]?.trim() ?? ""
  const summary =
    firstLine.length > TITLE_SUMMARY_MAX
      ? `${firstLine.slice(0, TITLE_SUMMARY_MAX - 1).trimEnd()}…`
      : firstLine
  return `${kindLabel(t, kind)}: ${summary}`
}

/** The task's description: the feedback, then where it was given. */
export function feedbackDescription(
  t: TFunction,
  kind: FeedbackKind,
  text: string,
  target: FeedbackTarget,
  /** The uploaded picture of the area, if one goes along. */
  screenshotUrl?: string | null,
): string {
  const page = target.pageTitle
    ? `${target.pageTitle} (\`${target.page}\`)`
    : `\`${target.page}\``
  const where = target.label
    ? t("feedback.task.whereArea", {
        kind: kindLabel(t, kind),
        area: target.label,
        page,
      })
    : t("feedback.task.wherePage", { kind: kindLabel(t, kind), page })
  const picture = screenshotUrl
    ? `\n\n![${t("feedback.task.screenshot")}](${screenshotUrl})`
    : ""
  return `${text.trim()}\n\n---\n\n${where}${picture}`
}

export const feedbackKinds: FeedbackKind[] = [
  "bug",
  "change",
  "question",
  "praise",
]

export function kindLabel(t: TFunction, kind: FeedbackKind): string {
  switch (kind) {
    case "bug":
      return t("feedback.kind.bug")
    case "change":
      return t("feedback.kind.change")
    case "question":
      return t("feedback.kind.question")
    case "praise":
      return t("feedback.kind.praise")
  }
}

function clip(value: string | null, max: number): string | null {
  return value === null ? null : value.slice(0, max)
}
