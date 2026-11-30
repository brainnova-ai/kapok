import { Plugin, PluginKey } from "@tiptap/pm/state"
import type { EditorView } from "@tiptap/pm/view"
import { Extension } from "@tiptap/react"
import { setImagePreview } from "./imagePreviewStore"

/** Uploads a file and gives back its address for the text, or null when it failed (the
 *  upload says why). */
export type UploadImage = (file: File) => Promise<string | null>

function imageFiles(files: FileList | undefined | null): File[] {
  return [...(files ?? [])].filter((file) => file.type.startsWith("image/"))
}

/** Uploads the images one after the other and puts each where `at` says, below the one
 *  before. */
async function insertImages(
  view: EditorView,
  files: File[],
  upload: UploadImage,
  at: () => number,
) {
  let pos = at()
  for (const file of files) {
    const src = await upload(file)
    if (src === null || view.isDestroyed) continue
    const image = view.state.schema.nodes.image
    if (!image) return
    const node = image.create({ src, alt: file.name })
    const tr = view.state.tr.insert(
      Math.min(pos, view.state.doc.content.size),
      node,
    )
    view.dispatch(tr)
    pos = Math.min(pos + node.nodeSize, view.state.doc.content.size)
  }
}

/** Screenshots and pictures pasted (Ctrl+V) or dropped into the editor are uploaded and
 *  appear in the text as images (`![name](/api/files/…)` in the markdown). */
export const ImageUpload = Extension.create<{ upload: UploadImage | null }>({
  name: "imageUpload",
  addOptions() {
    return { upload: null }
  },
  addProseMirrorPlugins() {
    const upload = this.options.upload
    if (!upload) return []
    return [
      new Plugin({
        key: new PluginKey("imageUpload"),
        props: {
          handlePaste: (view, event) => {
            const files = imageFiles(event.clipboardData?.files)
            if (files.length === 0) return false
            event.preventDefault()
            void insertImages(
              view,
              files,
              upload,
              () => view.state.selection.from,
            )
            return true
          },
          handleDrop: (view, event, _slice, moved) => {
            if (moved) return false
            const files = imageFiles(event.dataTransfer?.files)
            if (files.length === 0) return false
            event.preventDefault()
            const dropped = view.posAtCoords({
              left: event.clientX,
              top: event.clientY,
            })?.pos
            void insertImages(
              view,
              files,
              upload,
              () => dropped ?? view.state.selection.from,
            )
            return true
          },
        },
      }),
    ]
  },
})

/** An image opens large over the page (ImagePreview): with a click or tap where the text
 *  is only shown (a sent message), with a double click while writing (a click selects it
 *  there). */
export const ImageOpen = Extension.create({
  name: "imageOpen",
  addProseMirrorPlugins() {
    const open = (view: EditorView, event: MouseEvent, editing: boolean) => {
      if (view.editable !== editing) return false
      const image =
        event.target instanceof HTMLImageElement ? event.target : null
      if (!image || event.button !== 0) return false
      event.preventDefault()
      setImagePreview({ src: image.src, alt: image.alt })
      return true
    }
    return [
      new Plugin({
        key: new PluginKey("imageOpen"),
        props: {
          handleDOMEvents: {
            click: (view, event) => open(view, event, false),
            dblclick: (view, event) => open(view, event, true),
          },
        },
      }),
    ]
  },
})
