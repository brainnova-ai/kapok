import { useLocation } from "@tanstack/react-router"
import {
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  UsersRoundIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { useListAllocations } from "@/api/generated/allocations/allocations"
import type {
  AllocationRead,
  ProjectRead,
  ProjectRef,
} from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { UserAvatar } from "@/features/tasks/Assignees"
import { formatDateRange, formatDuration } from "@/lib/format"

import {
  AllocationFormDialog,
  useDeleteAllocation,
} from "./AllocationFormDialog"

/** The section's element id, for links like `/projects/X#reservations` (the planning). */
export const RESERVATIONS_ANCHOR = "reservations"

/** Scrolls the section into view when the URL names it, once its rows have loaded (the
 *  router tries on navigation, but the page is still loading then). Once per navigation
 *  (each has its own history entry), so following the link again from the open page
 *  scrolls again, and a refetch doesn't. */
function useReservationsAnchor(ready: boolean) {
  const navigation = useLocation({
    select: (location) =>
      location.hash === RESERVATIONS_ANCHOR
        ? (location.state.__TSR_key ?? location.state.key ?? location.href)
        : undefined,
  })
  const scrolledFor = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (
      !ready ||
      navigation === undefined ||
      scrolledFor.current === navigation
    )
      return
    const element = document.getElementById(RESERVATIONS_ANCHOR)
    if (!element) return
    scrolledFor.current = navigation
    element.scrollIntoView({ block: "start" })
  }, [ready, navigation])
}

/** The project's reservations ("Reservierungen"): time it needs per week before there
 *  are tasks for it. Templates have none; an archived project shows its own but takes
 *  no new ones. */
export function ProjectAllocations({
  project,
}: {
  project: ProjectRef & Pick<ProjectRead, "archived_at">
}) {
  const { t } = useTranslation()
  const allocations = useListAllocations(
    { project_id: project.id },
    { query: { enabled: !project.is_template } },
  )
  // The reservation stays set while the dialog closes, so its texts don't change first.
  const [dialog, setDialog] = useState<{
    open: boolean
    allocation?: AllocationRead
  }>({ open: false })
  const deleteAllocation = useDeleteAllocation()
  useReservationsAnchor(allocations.data !== undefined)

  if (project.is_template) return null

  function content() {
    // Errors only count without data: a failed background refetch keeps the last rows.
    if (allocations.data === undefined) {
      if (!allocations.isError) return <Skeleton className="h-16 w-full" />
      return (
        <div className="flex items-center gap-3">
          <p className="text-muted-foreground text-sm">
            {t("allocations.loadError")}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void allocations.refetch()}
          >
            {t("actions.retry")}
          </Button>
        </div>
      )
    }
    if (allocations.data.length === 0) return null
    return (
      <div className="border-y">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">
                {t("allocations.columns.person")}
              </TableHead>
              <TableHead className="w-28 text-right">
                {t("allocations.columns.perWeek")}
              </TableHead>
              <TableHead className="w-56">
                {t("allocations.columns.period")}
              </TableHead>
              <TableHead>{t("allocations.columns.note")}</TableHead>
              <TableHead className="w-12 pr-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {allocations.data.map((allocation) => (
              <AllocationRow
                key={allocation.id}
                allocation={allocation}
                onEdit={() => setDialog({ open: true, allocation })}
                onDelete={() => void deleteAllocation(allocation)}
              />
            ))}
          </TableBody>
        </Table>
      </div>
    )
  }

  return (
    <section id={RESERVATIONS_ANCHOR} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">{t("allocations.title")}</h2>
          <p className="text-muted-foreground text-sm">
            {t("allocations.description")}
          </p>
        </div>
        {project.archived_at === null && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDialog({ open: true })}
          >
            <PlusIcon data-icon="inline-start" />
            {t("allocations.add")}
          </Button>
        )}
      </div>
      {content()}
      <AllocationFormDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}
        project={project}
        allocation={dialog.allocation}
      />
    </section>
  )
}

function AllocationRow({
  allocation,
  onEdit,
  onDelete,
}: {
  allocation: AllocationRead
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const period = formatDateRange(allocation.starts_on, allocation.ends_on)
  const person = allocation.user?.name ?? t("allocations.someone")
  return (
    <TableRow>
      <TableCell className="pl-4">
        {allocation.user ? (
          <span className="flex items-center gap-2">
            <UserAvatar user={allocation.user} className="size-5" />
            {allocation.user.name}
          </span>
        ) : (
          <span className="text-muted-foreground flex items-center gap-2">
            <UsersRoundIcon aria-hidden className="size-4" />
            {t("allocations.someone")}
          </span>
        )}
      </TableCell>
      <TableCell className="text-right font-mono">
        {formatDuration(allocation.minutes_per_week)}
      </TableCell>
      <TableCell className="font-mono">{period}</TableCell>
      <Hint label={allocation.note || undefined} whenCut>
        <TableCell className="text-muted-foreground max-w-80 truncate">
          {allocation.note}
        </TableCell>
      </Hint>
      <TableCell className="pr-4 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("allocations.menu", { person, period })}
              />
            }
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <PencilIcon />
              {t("actions.edit")}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2Icon />
              {t("actions.delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  )
}
