import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { MessageSquareIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  getListFeedbackQueryKey,
  useListFeedback,
} from "@/api/generated/feedback/feedback"
import type {
  FeedbackKind,
  FeedbackRead,
  TaskStatus,
} from "@/api/generated/model"
import { useUpdateTask } from "@/api/generated/tasks/tasks"
import { Page } from "@/components/Page"
import { SortableTableHead } from "@/components/SortableTableHead"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { UserAvatar } from "@/features/tasks/Assignees"
import { isOpen, StatusSelect } from "@/features/tasks/status"
import { formatDate } from "@/lib/format"
import { useTableSort } from "@/lib/useTableSort"

import { feedbackKinds, kindLabel } from "./target"

const OPEN = "open"
const ALL = "all"
const ANY_KIND = "any"

/** Everything the team has said about kapok, newest first. Each feedback is a task in the
 *  project "kapok Feedback": its status here is the task's, and the title opens it. */
export function FeedbackPage() {
  const { t } = useTranslation()
  const feedback = useListFeedback()
  const [shown, setShown] = useState<typeof OPEN | typeof ALL>(OPEN)
  const [kind, setKind] = useState<FeedbackKind | typeof ANY_KIND>(ANY_KIND)

  function content() {
    if (feedback.data === undefined) {
      return feedback.isError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("feedback.page.loadError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => void feedback.refetch()}>
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <Skeleton className="h-40 w-full" />
      )
    }
    const items = feedback.data.filter(
      (item) =>
        item.task.archived_at === null &&
        (shown === ALL || isOpen(item.task.status)) &&
        (kind === ANY_KIND || item.kind === kind),
    )
    if (items.length === 0) {
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MessageSquareIcon />
            </EmptyMedia>
            <EmptyTitle>{t("feedback.page.empty")}</EmptyTitle>
            <EmptyDescription>{t("feedback.page.emptyHint")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )
    }
    return <FeedbackTable items={items} />
  }

  const kinds = [
    { value: ANY_KIND, label: t("feedback.page.anyKind") },
    ...feedbackKinds.map((value) => ({ value, label: kindLabel(t, value) })),
  ]
  return (
    <Page>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">
          {t("feedback.page.title")}
        </h1>
        <p className="text-muted-foreground text-sm">
          {t("feedback.page.subtitle")}
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          variant="outline"
          size="sm"
          aria-label={t("feedback.page.shown")}
          value={[shown]}
          onValueChange={(value) => {
            if (value[0] === OPEN || value[0] === ALL) setShown(value[0])
          }}
        >
          <ToggleGroupItem value={OPEN}>
            {t("feedback.page.open")}
          </ToggleGroupItem>
          <ToggleGroupItem value={ALL}>
            {t("feedback.page.all")}
          </ToggleGroupItem>
        </ToggleGroup>
        <Select
          items={kinds}
          value={kind}
          onValueChange={(value) => {
            if (value) setKind(value)
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-44"
            aria-label={t("feedback.dialog.kind")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {kinds.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {content()}
    </Page>
  )
}

const SORT_KEYS = ["kind", "feedback", "where", "from", "status"] as const

// Open ones first.
const STATUS_ORDER: TaskStatus[] = [
  "not_started",
  "in_progress",
  "paused",
  "done",
  "closed",
]

function sortValue(
  item: FeedbackRead,
  key: (typeof SORT_KEYS)[number],
): string | number | null {
  switch (key) {
    case "kind":
      return item.kind
    case "feedback":
      return item.task.title
    case "where":
      return item.element_label ?? item.page_path
    case "from":
      return item.created_at
    case "status":
      return STATUS_ORDER.indexOf(item.task.status)
  }
}

function FeedbackTable({ items }: { items: FeedbackRead[] }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateTask()
  const { sorting, sorted } = useTableSort(
    "kapok.feedback-sort",
    SORT_KEYS,
    sortValue,
  )

  async function setStatus(item: FeedbackRead, status: TaskStatus) {
    try {
      await update.mutateAsync({ taskId: item.task.id, data: { status } })
      void queryClient.invalidateQueries({
        queryKey: getListFeedbackQueryKey(),
      })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <div className="border-y">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableTableHead column="kind" {...sorting} className="w-36 pl-4">
              {t("feedback.dialog.kind")}
            </SortableTableHead>
            <SortableTableHead column="feedback" {...sorting}>
              {t("feedback.page.feedback")}
            </SortableTableHead>
            <SortableTableHead column="where" {...sorting}>
              {t("feedback.page.where")}
            </SortableTableHead>
            <SortableTableHead column="from" {...sorting} className="w-44">
              {t("feedback.page.from")}
            </SortableTableHead>
            <SortableTableHead
              column="status"
              {...sorting}
              className="w-40 pr-4"
            >
              {t("feedback.page.status")}
            </SortableTableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted(items).map((item) => (
            <TableRow key={item.id}>
              <TableCell className="pl-4">
                <Badge
                  variant={item.kind === "bug" ? "destructive" : "outline"}
                >
                  {kindLabel(t, item.kind)}
                </Badge>
              </TableCell>
              <TableCell className="max-w-0 min-w-64">
                <Link
                  to="/tasks/$taskKey"
                  params={{ taskKey: item.task.key }}
                  className="block truncate font-medium hover:underline"
                >
                  {item.task.title}
                </Link>
                <span className="text-muted-foreground font-mono text-xs">
                  {item.task.key}
                </span>
              </TableCell>
              <TableCell className="max-w-0 min-w-48">
                <span className="block truncate">
                  {item.element_label ?? t("feedback.page.wholePage")}
                </span>
                <span className="text-muted-foreground block truncate font-mono text-xs">
                  {item.page_path}
                </span>
              </TableCell>
              <TableCell>
                <span className="flex items-center gap-2">
                  <UserAvatar user={item.created_by} className="size-5" />
                  <span className="truncate">{item.created_by.name}</span>
                </span>
                <span className="text-muted-foreground text-xs">
                  {formatDate(item.created_at)}
                </span>
              </TableCell>
              <TableCell className="pr-4">
                <StatusSelect
                  value={item.task.status}
                  taskId={item.task.id}
                  onChange={(status) => void setStatus(item, status)}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
