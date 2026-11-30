import {
  ArchiveIcon,
  DownloadIcon,
  ExternalLinkIcon,
  PaperclipIcon,
} from "lucide-react"
import { type DragEvent, type ReactNode, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import type { AttachmentRead } from "@/api/generated/model"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatDate, formatFileSize } from "@/lib/format"
import { cn } from "@/lib/utils"

import { downloadUrl, FileName } from "./FileName"
import { type AttachTarget, useAttachmentActions } from "./useAttachments"

function hasFiles(event: DragEvent) {
  return event.dataTransfer.types.includes("Files")
}

/** Files of a task or a project: added with the button or dropped onto the section,
 *  opened or saved from their row, archived with an undo. `actions` adds buttons next
 *  to "Datei anhängen" (e.g. a Drive link). */
export function AttachmentsBox({
  target,
  heading,
  files,
  isPending,
  actions,
}: {
  target: AttachTarget
  heading: ReactNode
  files: AttachmentRead[]
  isPending: boolean
  actions?: ReactNode
}) {
  const { t } = useTranslation()
  const { attach, archive } = useAttachmentActions()
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)

  async function add(list: FileList | null) {
    const picked = [...(list ?? [])]
    if (picked.length === 0) return
    setUploading(picked.map((file) => file.name))
    try {
      await attach(target, picked)
    } finally {
      setUploading([])
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the button below is the accessible way to add files
    <section
      className="flex flex-col gap-2"
      onDragOver={(event) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setDragging(false)
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        setDragging(false)
        void add(event.dataTransfer.files)
      }}
    >
      <h2 className="text-base font-semibold">
        {heading}
        {files.length > 0 && (
          <span className="text-muted-foreground ml-2 font-mono text-xs font-normal">
            {files.length}
          </span>
        )}
      </h2>
      <div
        className={cn(
          "rounded-sm border-y transition-colors",
          dragging && "bg-accent ring-primary ring-2",
        )}
      >
        {files.length > 0 && (
          <ul className="divide-y">
            {files.map((file) => (
              <AttachmentRow
                key={file.id}
                file={file}
                onArchive={() => void archive(file)}
              />
            ))}
          </ul>
        )}
        {isPending && <Skeleton className="m-2 h-8" />}
        {uploading.map((name) => (
          <div
            key={name}
            className="text-muted-foreground flex items-center gap-2 border-t px-3 py-1.5 text-sm first:border-t-0"
          >
            <Spinner className="size-4" />
            <span className="truncate">{name}</span>
          </div>
        ))}
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 px-2 py-1",
            (files.length > 0 || uploading.length > 0) && "border-t",
          )}
        >
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            disabled={uploading.length > 0}
            onClick={() => input.current?.click()}
          >
            <PaperclipIcon data-icon="inline-start" />
            {t("files.attach")}
          </Button>
          {actions}
          <span className="text-muted-foreground hidden text-xs sm:inline">
            {t("files.dropHint")}
          </span>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label={t("files.attach")}
            onChange={(event) => {
              void add(event.target.files)
              event.target.value = ""
            }}
          />
        </div>
      </div>
    </section>
  )
}

function AttachmentRow({
  file,
  onArchive,
}: {
  file: AttachmentRead
  onArchive: () => void
}) {
  const { t } = useTranslation()
  const link = file.link_url
  return (
    <li className="flex items-center gap-3 px-3 py-1.5">
      <FileName file={file} className="flex-1" />
      <span className="text-muted-foreground hidden shrink-0 truncate text-xs md:inline">
        {t("files.uploaded", {
          name: file.uploaded_by.name,
          date: formatDate(file.created_at),
        })}
      </span>
      {/* A link has no size; its address is what it is. */}
      <span className="text-muted-foreground w-16 shrink-0 text-right font-mono text-xs">
        {link ? "" : formatFileSize(file.size_bytes)}
      </span>
      <div className="flex shrink-0 items-center">
        <Tooltip>
          <TooltipTrigger
            render={
              <a
                href={link ?? downloadUrl(file)}
                target={link ? "_blank" : undefined}
                rel={link ? "noopener noreferrer" : undefined}
                aria-label={link ? t("files.openLink") : t("files.download")}
                className={buttonVariants({
                  variant: "ghost",
                  size: "icon-sm",
                  className: "text-muted-foreground",
                })}
              />
            }
          >
            {link ? <ExternalLinkIcon /> : <DownloadIcon />}
          </TooltipTrigger>
          <TooltipContent>
            {link ? t("files.openLink") : t("files.download")}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={t("files.archive")}
                onClick={onArchive}
              />
            }
          >
            <ArchiveIcon />
          </TooltipTrigger>
          <TooltipContent>{t("files.archive")}</TooltipContent>
        </Tooltip>
      </div>
    </li>
  )
}
