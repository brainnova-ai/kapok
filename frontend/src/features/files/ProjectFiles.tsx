import { Link } from "@tanstack/react-router"
import { DownloadIcon, Link2Icon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { useListAttachments } from "@/api/generated/files/files"
import type { AttachmentRead, ProjectRead } from "@/api/generated/model"
import { SortableTableHead } from "@/components/SortableTableHead"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatDate, formatFileSize } from "@/lib/format"
import { useTableSort } from "@/lib/useTableSort"
import { cn } from "@/lib/utils"

import { AttachmentsBox } from "./AttachmentsBox"
import { FileLinkDialog } from "./FileLinkDialog"
import { downloadUrl, FileName } from "./FileName"

/** The project's "Dateien" tab: its own files and links, added here for the whole
 *  project (dropped, picked, or a Drive link), and below, to look at and open, the files
 *  attached to its tasks; newest first. */
export function ProjectFiles({ project }: { project: ProjectRead }) {
  const { t } = useTranslation()
  const files = useListAttachments({ project_id: project.id })
  const [linking, setLinking] = useState(false)
  const all = files.data ?? []
  const own = all.filter((file) => file.task === null)
  const onTasks = all.filter((file) => file.task !== null)

  return (
    <div className="flex flex-col gap-8">
      <AttachmentsBox
        target={{ project_id: project.id }}
        heading={t("files.projectHeading")}
        files={own}
        isPending={files.isPending}
        actions={
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => setLinking(true)}
          >
            <Link2Icon data-icon="inline-start" />
            {t("files.link.action")}
          </Button>
        }
      />
      <FileLinkDialog
        projectId={project.id}
        open={linking}
        onOpenChange={setLinking}
      />
      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">
          {t("files.fromTasksHeading")}
          {onTasks.length > 0 && (
            <span className="text-muted-foreground ml-2 font-mono text-xs font-normal">
              {onTasks.length}
            </span>
          )}
        </h2>
        {onTasks.length > 0 ? (
          <TaskFilesTable files={onTasks} />
        ) : (
          !files.isPending && (
            <p className="text-muted-foreground text-sm">
              {t("files.fromTasksEmpty")}
            </p>
          )
        )}
      </section>
    </div>
  )
}

/** The files attached to the project's tasks, with their task. */
const SORT_KEYS = ["name", "task", "uploaded", "size"] as const

function sortValue(
  file: AttachmentRead,
  key: (typeof SORT_KEYS)[number],
): string | number | null {
  switch (key) {
    case "name":
      return file.name
    case "task":
      return file.task?.title ?? null
    case "uploaded":
      return file.created_at
    case "size":
      // Links have no size.
      return file.link_url === null ? file.size_bytes : null
  }
}

function TaskFilesTable({ files }: { files: AttachmentRead[] }) {
  const { t } = useTranslation()
  const { sorting, sorted } = useTableSort(
    "kapok.task-files-sort",
    SORT_KEYS,
    sortValue,
  )
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <SortableTableHead column="name" {...sorting}>
            {t("files.columns.name")}
          </SortableTableHead>
          <SortableTableHead
            column="task"
            {...sorting}
            className="hidden sm:table-cell"
          >
            {t("files.columns.task")}
          </SortableTableHead>
          <SortableTableHead
            column="uploaded"
            {...sorting}
            className="hidden md:table-cell"
          >
            {t("files.columns.uploaded")}
          </SortableTableHead>
          <SortableTableHead
            column="size"
            {...sorting}
            className="hidden text-right sm:table-cell"
          >
            {t("files.columns.size")}
          </SortableTableHead>
          <TableHead className="w-10">
            <span className="sr-only">{t("files.download")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted(files).map((file) => (
          <TableRow key={file.id}>
            <TableCell className="max-w-64">
              <FileName file={file} />
              {/* On a phone the task goes under the name instead of its own column. */}
              <TaskLink
                file={file}
                className="text-muted-foreground text-xs sm:hidden"
              />
            </TableCell>
            <TableCell className="hidden max-w-56 sm:table-cell">
              <TaskLink file={file} />
            </TableCell>
            <TableCell className="text-muted-foreground hidden md:table-cell">
              {t("files.uploaded", {
                name: file.uploaded_by.name,
                date: formatDate(file.created_at),
              })}
            </TableCell>
            <TableCell className="text-muted-foreground hidden text-right font-mono text-xs sm:table-cell">
              {formatFileSize(file.size_bytes)}
            </TableCell>
            <TableCell className="py-0">
              <a
                href={downloadUrl(file)}
                aria-label={t("files.download")}
                className={buttonVariants({
                  variant: "ghost",
                  size: "icon-sm",
                  className: "text-muted-foreground",
                })}
              >
                <DownloadIcon />
              </a>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function TaskLink({
  file,
  className,
}: {
  file: AttachmentRead
  className?: string
}) {
  return (
    <Link
      to="/tasks/$taskKey"
      params={{ taskKey: file.task?.key ?? "" }}
      className={cn("block truncate hover:underline", className)}
    >
      {file.task?.title}
    </Link>
  )
}
