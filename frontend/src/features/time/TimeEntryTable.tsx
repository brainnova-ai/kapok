import { Link } from "@tanstack/react-router"
import { EllipsisIcon, LockIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { TimeEntryRead } from "@/api/generated/model"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { UserAvatar } from "@/features/tasks/Assignees"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { formatDate, formatDuration } from "@/lib/format"

import { useTimeEntryMutations } from "./useTimeMutations"

/** Time entries as a compact table. Actions show only on entries you may change. */
export function TimeEntryTable({
  entries,
  showTask = true,
  showUser = true,
  onEdit,
}: {
  entries: TimeEntryRead[]
  showTask?: boolean
  showUser?: boolean
  onEdit: (entry: TimeEntryRead) => void
}) {
  const { t } = useTranslation()
  const { me, isAdmin } = useIsAdmin()
  const { deleteEntry } = useTimeEntryMutations()

  const canEdit = (entry: TimeEntryRead) =>
    me.data !== undefined && (entry.user.id === me.data.id || isAdmin)

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">{t("time.fields.date")}</TableHead>
          {showUser && <TableHead>{t("time.fields.user")}</TableHead>}
          {showTask && <TableHead>{t("time.fields.task")}</TableHead>}
          <TableHead>{t("time.fields.note")}</TableHead>
          <TableHead className="w-28">{t("time.fields.billable")}</TableHead>
          <TableHead className="w-24 text-right">
            {t("time.fields.duration")}
          </TableHead>
          <TableHead className="w-10">
            <span className="sr-only">{t("time.fields.actions")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry) => (
          <TableRow key={entry.id}>
            <TableCell className="font-mono">
              {formatDate(entry.work_date)}
            </TableCell>
            {showUser && (
              <TableCell>
                <span className="flex items-center gap-2">
                  <UserAvatar user={entry.user} className="size-5" />
                  {entry.user.name}
                </span>
              </TableCell>
            )}
            {showTask && (
              <TableCell className="max-w-72">
                <Link
                  to="/tasks/$taskKey"
                  params={{ taskKey: entry.task.key }}
                  className="flex min-w-0 items-baseline gap-2 hover:underline"
                >
                  <span className="truncate">{entry.task.title}</span>
                </Link>
              </TableCell>
            )}
            <TableCell className="text-muted-foreground max-w-80 truncate">
              {entry.note}
            </TableCell>
            <TableCell>
              {/* The dots match the billable colors in the reports chart. */}
              {entry.billable ? (
                <Badge variant="outline">
                  <span
                    aria-hidden
                    className="bg-chart-billable size-1.5 rounded-full"
                  />
                  {t("time.billable.yes")}
                </Badge>
              ) : (
                <span className="text-muted-foreground inline-flex items-center gap-1.5 px-2 text-xs">
                  <span
                    aria-hidden
                    className="bg-chart-non-billable size-1.5 rounded-full"
                  />
                  {t("time.billable.no")}
                </span>
              )}
            </TableCell>
            <TableCell className="text-right font-mono">
              {entry.running ? (
                <Badge className="bg-cta/20 text-heading">
                  <span
                    aria-hidden
                    className="bg-cta size-1.5 animate-pulse rounded-full"
                  />
                  {t("time.running")}
                </Badge>
              ) : (
                formatDuration(entry.duration_minutes ?? 0)
              )}
            </TableCell>
            <TableCell>
              {entry.locked && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span
                        role="img"
                        aria-label={t("billing.entryLocked")}
                        className="text-muted-foreground inline-flex px-2"
                      />
                    }
                  >
                    <LockIcon className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>{t("billing.entryLocked")}</TooltipContent>
                </Tooltip>
              )}
              {canEdit(entry) && !entry.running && !entry.locked && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("time.actions.menu")}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => onEdit(entry)}>
                      <PencilIcon />
                      {t("actions.edit")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => void deleteEntry(entry)}
                    >
                      <Trash2Icon />
                      {t("actions.delete")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
