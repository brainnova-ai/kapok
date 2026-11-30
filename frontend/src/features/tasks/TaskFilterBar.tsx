import {
  ListFilterIcon,
  OctagonMinusIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { useListCustomers } from "@/api/generated/customers/customers"
import { useListProjects } from "@/api/generated/projects/projects"
import { useListUsers } from "@/api/generated/users/users"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Toggle } from "@/components/ui/toggle"

import {
  type DueFilter,
  hasActiveFilters,
  type StatusFilter,
  type TaskFilters,
} from "./filters"
import { StatusIcon, statuses, statusLabel } from "./status"

const ANY = "any"

interface TaskFilterBarProps {
  filters: TaskFilters
  onChange: (filters: TaskFilters) => void
  /** Which filters to show; the board has columns per status, My tasks is always "me"
   *  and lists paused tasks in their own group. */
  show?: {
    assignee?: boolean
    status?: boolean
    due?: boolean
    blocked?: boolean
    /** Meine Arbeit's: one customer, one project, new for me. */
    customer?: boolean
    project?: boolean
    recent?: boolean
  }
  /** What "no status filter" means on this page (shown as the empty choice). */
  defaultStatus?: StatusFilter
  /** The page's favorite button, last in the bar. */
  favorites?: React.ReactNode
}

/** One "Filter" button with the filters in a popover; the active ones stand next to it as
 *  chips that remove themselves, so the bar shows what's filtered and nothing else. */
export function TaskFilterBar({
  filters,
  onChange,
  show = {
    assignee: true,
    status: true,
    due: true,
    blocked: true,
  },
  defaultStatus = "all",
  favorites,
}: TaskFilterBarProps) {
  const { t } = useTranslation()
  const users = useListUsers()
  const customers = useListCustomers(undefined, {
    query: { enabled: show.customer === true },
  })
  const projects = useListProjects(undefined, {
    query: { enabled: show.project === true },
  })
  const customerItems = [
    { value: ANY, label: t("tasks.filters.anyCustomer") },
    ...(customers.data ?? []).map((customer) => ({
      value: customer.id,
      label: customer.name,
    })),
  ]
  // A customer picked: only its projects.
  const projectItems = [
    { value: ANY, label: t("tasks.filters.anyProject") },
    ...(projects.data ?? [])
      .filter(
        (project) =>
          !project.is_template &&
          (!filters.customer || project.customer?.id === filters.customer),
      )
      .map((project) => ({ value: project.id, label: project.name })),
  ]

  const assigneeItems = [
    { value: ANY, label: t("tasks.filters.anyone") },
    { value: "me", label: t("tasks.filters.me") },
    ...(users.data ?? []).map((user) => ({ value: user.id, label: user.name })),
  ]
  const statusItems: { value: StatusFilter; label: string }[] = [
    { value: "all", label: t("tasks.filters.allStatuses") },
    { value: "open", label: t("tasks.filters.open") },
    ...statuses.map((status) => ({
      value: status,
      label: statusLabel(t, status),
    })),
  ]
  const dueItems: { value: DueFilter | typeof ANY; label: string }[] = [
    { value: ANY, label: t("tasks.filters.anyDue") },
    { value: "overdue", label: t("tasks.filters.overdue") },
    { value: "today", label: t("tasks.filters.today") },
    { value: "week", label: t("tasks.filters.week") },
  ]

  const chips: { key: string; label: string; clear: TaskFilters }[] = []
  if (show.assignee && filters.assignee) {
    const user = users.data?.find(
      (candidate) => candidate.id === filters.assignee,
    )
    // Someone not (or no longer) in the list, e.g. from a pasted link: like the saved
    // filters' summary. "…" while the list loads.
    const name =
      user?.name ?? (users.isPending ? "…" : t("views.unknownPerson"))
    chips.push({
      key: "assignee",
      label:
        filters.assignee === "me"
          ? t("tasks.filters.me")
          : t("tasks.filters.assignedTo", { name }),
      clear: { assignee: undefined },
    })
  }
  if (show.status && filters.status) {
    const item = statusItems.find(
      (candidate) => candidate.value === filters.status,
    )
    if (item)
      chips.push({
        key: "status",
        label: item.label,
        clear: { status: undefined },
      })
  }
  if (show.due && filters.due) {
    const item = dueItems.find((candidate) => candidate.value === filters.due)
    if (item)
      chips.push({ key: "due", label: item.label, clear: { due: undefined } })
  }
  if (show.customer && filters.customer) {
    chips.push({
      key: "customer",
      label:
        customers.data?.find((customer) => customer.id === filters.customer)
          ?.name ?? t("tasks.filters.customer"),
      clear: { customer: undefined },
    })
  }
  if (show.project && filters.project) {
    chips.push({
      key: "project",
      label:
        projects.data?.find((project) => project.id === filters.project)
          ?.name ?? t("tasks.filters.project"),
      clear: { project: undefined },
    })
  }
  if (show.recent && filters.recent) {
    chips.push({
      key: "recent",
      label: t("tasks.filters.recent"),
      clear: { recent: undefined },
    })
  }
  if (show.blocked && filters.blocked) {
    chips.push({
      key: "blocked",
      label: t("tasks.dependencies.blocked"),
      clear: { blocked: undefined },
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((chip) => (
        <Button
          key={chip.key}
          variant="secondary"
          size="sm"
          aria-label={t("tasks.filters.remove", { name: chip.label })}
          onClick={() => onChange({ ...filters, ...chip.clear })}
        >
          {chip.label}
          <XIcon data-icon="inline-end" />
        </Button>
      ))}
      <Popover>
        <PopoverTrigger render={<Button variant="outline" size="sm" />}>
          <ListFilterIcon data-icon="inline-start" />
          {t("tasks.filters.button")}
          {chips.length > 0 && (
            <Badge variant="secondary" className="font-mono">
              {chips.length}
            </Badge>
          )}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-60">
          {show.assignee && (
            <Select
              items={assigneeItems}
              value={filters.assignee ?? ANY}
              onValueChange={(value) =>
                onChange({
                  ...filters,
                  assignee: value === ANY || value === null ? undefined : value,
                })
              }
            >
              <SelectTrigger
                size="sm"
                className="w-full"
                aria-label={t("tasks.filters.assignee")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {assigneeItems.slice(0, 2).map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
                <SelectSeparator />
                {assigneeItems.slice(2).map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {show.status && (
            <Select
              items={statusItems}
              value={filters.status ?? defaultStatus}
              onValueChange={(value) =>
                onChange({
                  ...filters,
                  status:
                    value === null || value === defaultStatus
                      ? undefined
                      : value,
                })
              }
            >
              <SelectTrigger
                size="sm"
                className="w-full"
                aria-label={t("tasks.filters.status")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.value !== "all" && item.value !== "open" && (
                      <StatusIcon status={item.value} />
                    )}
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {show.due && (
            <Select
              items={dueItems}
              value={filters.due ?? ANY}
              onValueChange={(value) =>
                onChange({
                  ...filters,
                  due:
                    value === ANY || value === null
                      ? undefined
                      : (value as DueFilter),
                })
              }
            >
              <SelectTrigger
                size="sm"
                className="w-full"
                aria-label={t("tasks.filters.due")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {dueItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {show.customer && (
            <Select
              items={customerItems}
              value={filters.customer ?? ANY}
              onValueChange={(value) => {
                const customer =
                  value === ANY || value === null ? undefined : value
                const project = projects.data?.find(
                  (candidate) => candidate.id === filters.project,
                )
                onChange({
                  ...filters,
                  customer,
                  // A project of another customer would show nothing.
                  project:
                    customer && project && project.customer?.id !== customer
                      ? undefined
                      : filters.project,
                })
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full"
                aria-label={t("tasks.filters.customer")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {customerItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {show.project && (
            <Select
              items={projectItems}
              value={filters.project ?? ANY}
              onValueChange={(value) =>
                onChange({
                  ...filters,
                  project: value === ANY || value === null ? undefined : value,
                })
              }
            >
              <SelectTrigger
                size="sm"
                className="w-full"
                aria-label={t("tasks.filters.project")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {show.recent && (
            <Toggle
              variant="outline"
              size="sm"
              className="justify-start"
              pressed={filters.recent === true}
              onPressedChange={(pressed) =>
                onChange({ ...filters, recent: pressed ? true : undefined })
              }
            >
              <SparklesIcon data-icon="inline-start" />
              {t("tasks.filters.recent")}
            </Toggle>
          )}
          {show.blocked && (
            <Toggle
              variant="outline"
              size="sm"
              className="justify-start"
              pressed={filters.blocked === true}
              onPressedChange={(pressed) =>
                onChange({ ...filters, blocked: pressed ? true : undefined })
              }
            >
              <OctagonMinusIcon data-icon="inline-start" />
              {t("tasks.dependencies.blocked")}
            </Toggle>
          )}
          {hasActiveFilters(filters) && (
            <Button
              variant="ghost"
              size="sm"
              className="justify-start"
              onClick={() => onChange({})}
            >
              <XIcon data-icon="inline-start" />
              {t("tasks.filters.reset")}
            </Button>
          )}
        </PopoverContent>
      </Popover>
      {favorites}
    </div>
  )
}
