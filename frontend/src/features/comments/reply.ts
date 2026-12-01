const MENTION = /\[@\s[^\]]*?\blabel="([^"]*)"[^\]]*\]/g
const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g
const LINK = /\[([^\]]*)\]\([^)]*\)/g

/** A message's markdown as one short line of plain text for a reply's quote: mentions as
 *  "@Name", images by their name, links by their text, formatting and line breaks gone,
 *  cut at a word with "…" when longer than `max` characters. */
export function quoteText(markdown: string, max = 140): string {
  const text = markdown
    .replace(MENTION, "@$1")
    .replace(IMAGE, "$1")
    .replace(LINK, "$1")
    .replace(/^\s*(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+\.|>|#{1,6})\s+/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(" ")
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}
