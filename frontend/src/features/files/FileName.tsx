import { FileIcon, FileTextIcon, ImageIcon, Link2Icon } from "lucide-react"

import type { AttachmentRead } from "@/api/generated/model"
import { setImagePreview } from "@/components/imagePreviewStore"
import { cn } from "@/lib/utils"

const PDF = "application/pdf"

export function isImage(file: AttachmentRead): boolean {
  return file.content_type.startsWith("image/")
}

/** The address that saves the file under its name instead of showing it. */
export function downloadUrl(file: AttachmentRead): string {
  return `${file.url}?download=1`
}

function TypeIcon({ file }: { file: AttachmentRead }) {
  const className = "text-muted-foreground size-4 shrink-0"
  if (file.link_url) return <Link2Icon className={className} />
  if (isImage(file)) return <ImageIcon className={className} />
  if (file.content_type === PDF) return <FileTextIcon className={className} />
  return <FileIcon className={className} />
}

/** The file's name with its type's icon: an image opens large over the page, a PDF or a
 *  link (e.g. Google Drive) in a new tab, anything else is saved. */
export function FileName({
  file,
  className,
}: {
  file: AttachmentRead
  className?: string
}) {
  const label = (
    <>
      <TypeIcon file={file} />
      <span className="truncate">{file.name}</span>
    </>
  )
  const classes = cn(
    "flex min-w-0 items-center gap-2 text-left text-sm hover:underline",
    className,
  )
  if (isImage(file)) {
    return (
      <button
        type="button"
        className={classes}
        onClick={() => setImagePreview({ src: file.url, alt: file.name })}
      >
        {label}
      </button>
    )
  }
  if (file.content_type === PDF || file.link_url) {
    return (
      <a
        href={file.link_url ?? file.url}
        target="_blank"
        rel="noopener noreferrer"
        className={classes}
      >
        {label}
      </a>
    )
  }
  return (
    <a href={downloadUrl(file)} className={classes}>
      {label}
    </a>
  )
}
