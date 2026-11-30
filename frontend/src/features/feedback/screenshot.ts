import { domToBlob, domToCanvas } from "modern-screenshot"

// Sharp on high-density screens, without making huge files.
const MAX_SCALE = 2
// The upload's limit for images in texts is 10 MB: stay well below it.
const MAX_BYTES = 8 * 1024 * 1024
// The outline around the picked area, in CSS pixels (as the picking outline).
const OUTLINE = 3

function options() {
  return {
    scale: Math.min(window.devicePixelRatio || 1, MAX_SCALE),
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    filter: (node: Node) =>
      !(node instanceof Element && node.hasAttribute("data-feedback-ui")),
  }
}

/** A picture for the feedback, drawn from the page itself (no screen-sharing prompt): the
 *  part of the page in view, with the picked area outlined, so it's clear where on the
 *  page it is. Areas outside the page (a dialog, the sidebar) are drawn on their own.
 *  Null when the browser can't draw it. */
export async function captureFeedback(
  area: HTMLElement | null,
): Promise<Blob | null> {
  const content = document.getElementById("app-content")
  const page = content?.firstElementChild
  try {
    if (!content || !(page instanceof HTMLElement)) {
      return area ? await small(await domToBlob(area, options())) : null
    }
    if (area && !page.contains(area)) {
      return await small(await domToBlob(area, options()))
    }
    return await small(await inView(content, page, area))
  } catch {
    return null
  }
}

/** The page drawn whole, cut to what's in view, the area outlined. */
async function inView(
  content: HTMLElement,
  page: HTMLElement,
  area: HTMLElement | null,
): Promise<Blob> {
  const drawn = await domToCanvas(page, options())
  const pageBox = page.getBoundingClientRect()
  const view = content.getBoundingClientRect()
  const scale = drawn.width / pageBox.width
  const top = Math.max(0, view.top - pageBox.top)
  const height = Math.min(content.clientHeight, pageBox.height - top)

  const canvas = document.createElement("canvas")
  canvas.width = drawn.width
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext("2d")
  if (!context) throw new Error("no canvas")
  context.drawImage(
    drawn,
    0,
    top * scale,
    drawn.width,
    canvas.height,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  if (area) {
    const box = area.getBoundingClientRect()
    context.strokeStyle = getComputedStyle(document.documentElement)
      .getPropertyValue("--primary")
      .trim()
    context.lineWidth = OUTLINE * scale
    context.strokeRect(
      (box.left - pageBox.left) * scale,
      (box.top - pageBox.top - top) * scale,
      box.width * scale,
      box.height * scale,
    )
  }
  return await toBlob(canvas, "image/png")
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("no image"))),
      type,
      quality,
    ),
  )
}

/** Below the upload's limit: a too large PNG becomes a JPEG, else nothing. */
async function small(picture: Blob): Promise<Blob | null> {
  if (picture.size <= MAX_BYTES) return picture
  const image = await createImageBitmap(picture)
  const canvas = document.createElement("canvas")
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext("2d")?.drawImage(image, 0, 0)
  const jpeg = await toBlob(canvas, "image/jpeg", 0.85)
  return jpeg.size <= MAX_BYTES ? jpeg : null
}
