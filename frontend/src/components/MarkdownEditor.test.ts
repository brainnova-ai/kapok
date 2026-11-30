import { Editor } from "@tiptap/react"
import { describe, expect, it } from "vitest"

import { currentPreview, setImagePreview } from "./imagePreviewStore"
import { editorMarkdown, markdownExtensions } from "./MarkdownEditor"

function roundTrip(markdown: string): string {
  const editor = new Editor({
    extensions: markdownExtensions(),
    content: markdown,
    contentType: "markdown",
  })
  const result = editorMarkdown(editor)
  editor.destroy()
  return result
}

// Descriptions written before the editor existed must survive being opened and saved.
describe("markdown round trip", () => {
  it.each([
    ["headings", "## Ziel\n\n### Details"],
    ["inline marks", "**fett**, *kursiv*, ~~weg~~ und `code`"],
    ["links", "[Doku](https://example.com)"],
    ["bullet list", "- eins\n- zwei"],
    ["ordered list", "1. eins\n2. zwei"],
    ["checklist", "- [ ] offen\n- [x] erledigt"],
    ["quote", "> zitiert"],
    ["code block", "```\nconst a = 1\n```"],
    ["table", "| A | B |\n| --- | --- |\n| 1 | 2 |"],
  ])("keeps %s", (_name, markdown) => {
    const once = roundTrip(markdown)
    // Formatting may be normalized, but a second pass changes nothing and no text is lost.
    expect(roundTrip(once)).toBe(once)
    for (const word of markdown.match(/[\p{L}\d]+/gu) ?? []) {
      expect(once).toContain(word)
    }
  })

  it("keeps checklist state", () => {
    const result = roundTrip("- [ ] offen\n- [x] erledigt")
    expect(result).toMatch(/\[ \] offen/)
    expect(result).toMatch(/\[x\] erledigt/i)
  })

  it("drops empty checklist items, which would read back as literal text", () => {
    expect(roundTrip("- [ ] offen\n- [ ] ")).toBe("- [ ] offen")
  })
})

describe("images", () => {
  it("keeps an image", () => {
    const markdown =
      "Hier der Fehler:\n\n![Bildschirmfoto.png](/api/files/0197f000-0000-7000-8000-000000000000)"
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it("uploads a pasted screenshot and puts it into the text", async () => {
    const uploaded: string[] = []
    const editor = new Editor({
      extensions: markdownExtensions({
        upload: async (file) => {
          uploaded.push(file.name)
          return "/api/files/abc"
        },
      }),
      content: "Siehe:",
      contentType: "markdown",
    })
    const file = new File([new Uint8Array([137, 80, 78, 71])], "image.png", {
      type: "image/png",
    })
    const text = new File(["x"], "notes.txt", { type: "text/plain" })
    const paste = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(paste, "clipboardData", {
      value: { files: [file, text], getData: () => "" },
    })
    editor.view.dom.dispatchEvent(paste)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(uploaded).toEqual(["image.png"]) // only images
    expect(editorMarkdown(editor)).toContain("![image.png](/api/files/abc)")
    editor.destroy()
  })

  it("leaves the text alone when the upload failed", async () => {
    const editor = new Editor({
      extensions: markdownExtensions({ upload: async () => null }),
      content: "Siehe:",
      contentType: "markdown",
    })
    const paste = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(paste, "clipboardData", {
      value: {
        files: [new File(["x"], "a.png", { type: "image/png" })],
        getData: () => "",
      },
    })
    editor.view.dom.dispatchEvent(paste)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(editorMarkdown(editor)).toBe("Siehe:")
    editor.destroy()
  })
})

describe("image preview", () => {
  it("opens a sent image large on a click", () => {
    const editor = new Editor({
      editable: false,
      extensions: markdownExtensions(),
      content: "![shot.png](/api/files/abc)",
      contentType: "markdown",
    })
    const image = editor.view.dom.querySelector("img")
    if (!image) throw new Error("no image")
    image.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }))

    expect(currentPreview()).toEqual({
      src: expect.stringContaining("/api/files/abc"),
      alt: "shot.png",
    })
    setImagePreview(null)
    editor.destroy()
  })
})

describe("read-only text", () => {
  // A click is a transaction too; an editor would then add an empty line to type into.
  it("adds no empty line after a final list", () => {
    const editor = new Editor({
      editable: false,
      extensions: markdownExtensions({ readOnly: true }),
      content: "Liste:\n\n- eins\n- zwei",
      contentType: "markdown",
    })
    editor.view.dispatch(editor.state.tr.setSelection(editor.state.selection))

    expect(editor.state.doc.lastChild?.type.name).toBe("bulletList")
    editor.destroy()
  })
})
