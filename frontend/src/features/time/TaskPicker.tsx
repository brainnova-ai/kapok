import { useTranslation } from "react-i18next"

import type { ListTasksParams, TaskRead, TaskRef } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { useListTasks } from "@/api/generated/tasks/tasks"
import { useListTimeEntries } from "@/api/generated/time-entries/time-entries"
import { useGetMe } from "@/api/generated/users/users"
import { TruncatedText } from "@/components/TruncatedText"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from "@/components/ui/combobox"
import { Field, FieldLabel } from "@/components/ui/field"
import { ProjectDot } from "@/features/projects/color"
import { RECENT_DAYS as NEW_DAYS } from "@/features/tasks/filters"
import { openStatuses } from "@/features/tasks/status"
import { addDays, today } from "@/lib/dates"
import { useStoredState } from "@/lib/storedState"
import { bookingGroups, recentFirst, type TaskGroup } from "./recentTasks"

// "Lately" for `recent`: the days of time entries looked at.
const RECENT_DAYS = 60

/** Whether every word typed is somewhere in the task's text (its title, its parent's,
 *  its project and customer), in any order and case: "glob stripe" finds Globex's
 *  Stripe task. */
export function matchesQuery(text: string, query: string): boolean {
  const haystack = text.toLocaleLowerCase("de-DE")
  return query
    .toLocaleLowerCase("de-DE")
    .split(/\s+/)
    .every((word) => haystack.includes(word))
}

/** The statuses the picker offers by default. */
export const OPEN_STATUSES = openStatuses

/** Picks one task (by default an open one, from all projects, subtasks included),
 *  searchable by title, parent, project and customer. A subtask shows its parent ("Vertrieb › Meetings"), and the
 *  project when they're from several, so tasks with the same title can be told apart.
 *  With `recent` (for logging time), the list is grouped: the tasks you logged time on
 *  lately, then by customer and project (the ones you got in the last week first); a
 *  checkbox narrows it to your own tasks (the
 *  browser remembers it). The current value stays
 *  selectable even when that task is finished; `exclude` leaves out tasks by id. */
export function TaskPicker({
  value,
  onChange,
  id,
  placeholder,
  className,
  params = { status: OPEN_STATUSES },
  exclude = [],
  recent = false,
  "aria-invalid": ariaInvalid,
}: {
  value: TaskRef | null
  onChange: (task: TaskRef | null) => void
  id?: string
  placeholder?: string
  className?: string
  /** Which tasks to offer; default: the open ones. */
  params?: ListTasksParams
  exclude?: string[]
  /** Your recently booked tasks first (for logging time). */
  recent?: boolean
  "aria-invalid"?: boolean
}) {
  const { t } = useTranslation()
  // Within one project, the project would be the same on every row.
  const oneProject = params.project_id !== undefined
  const label = (task: TaskRef | TaskRead) =>
    "parent" in task && task.parent
      ? `${task.parent.title} › ${task.title}`
      : task.title
  const tasks = useListTasks(params)
  const me = useGetMe()
  const booked = useListTimeEntries(
    {
      user_id: me.data ? [me.data.id] : [],
      date_from: today(addDays(new Date(), -RECENT_DAYS)),
    },
    { query: { enabled: recent && me.data !== undefined } },
  )
  // Tasks you got in the last days come first within their project.
  const assignedLately = useListTasks(
    {
      ...params,
      assignee_id: me.data ? [me.data.id] : [],
      assigned_since: today(addDays(new Date(), -NEW_DAYS)),
    },
    { query: { enabled: recent && me.data !== undefined } },
  )
  const projects = useListProjects()
  const customerOf = (projectId: string) =>
    projects.data?.find((project) => project.id === projectId)?.customer
      ?.name ?? null
  // What the search looks through: the shown name, plus project and customer.
  const searchText = (task: TaskRef | TaskRead) =>
    "project" in task
      ? `${label(task)} ${task.project.name} ${customerOf(task.project.id) ?? ""}`
      : label(task)
  const [onlyMine, setOnlyMine] = useStoredState(
    "kapok.task-picker-mine",
    false,
    (stored) => (typeof stored === "boolean" ? stored : undefined),
  )
  const isNew = new Set((assignedLately.data ?? []).map((task) => task.id))
  const open = (tasks.data ?? [])
    .filter(
      (task) =>
        !exclude.includes(task.id) &&
        (!recent ||
          !onlyMine ||
          task.assignees.some((person) => person.id === me.data?.id)),
    )
    // A stable sort: otherwise the list's order stays.
    .sort((a, b) => Number(isNew.has(b.id)) - Number(isNew.has(a.id)))
  // A copy: the current value added below must not end up in `open`, which the groups
  // read their projects from.
  const items: (TaskRef | TaskRead)[] =
    recent && booked.data ? recentFirst(open, booked.data) : [...open]
  if (value && !items.some((task) => task.id === value.id)) {
    items.unshift(value)
  }
  const groups: TaskGroup<TaskRef | TaskRead>[] | null = recent
    ? bookingGroups(open, booked.data ?? [], {
        recentLabel: t("time.picker.recent"),
        customerOf,
      })
    : null
  const byProject = new Set(
    groups?.filter((group) => group.value !== t("time.picker.recent")),
  )
  // A finished task that's the current value: first, so it stays selectable.
  if (groups && value && !open.some((task) => task.id === value.id)) {
    groups.unshift({ value: t("time.picker.current"), items: [value] })
  }

  const item = (task: TaskRef | TaskRead, showProject = !oneProject) => (
    <ComboboxItem key={task.id} value={task}>
      {/* Cut off where long; the whole name on hover. */}
      <TruncatedText text={label(task)}>
        {"parent" in task && task.parent && (
          <span className="text-muted-foreground">{task.parent.title} › </span>
        )}
        {task.title}
      </TruncatedText>
      {/* Tells apart tasks with the same title ("Meeting") in different projects. */}
      {showProject && "project" in task && (
        <span className="text-muted-foreground ml-auto flex shrink-0 items-center gap-1.5 text-xs">
          <ProjectDot color={task.project.color} className="size-1.5" />
          {task.project.name}
        </span>
      )}
    </ComboboxItem>
  )

  const picker = (
    <Combobox
      items={groups ?? items}
      value={value}
      onValueChange={(task: TaskRef | null) => onChange(task)}
      itemToStringLabel={label}
      filter={(task: TaskRef | TaskRead, query: string) =>
        matchesQuery(searchText(task), query)
      }
      isItemEqualToValue={(a: TaskRef, b: TaskRef) => a.id === b.id}
    >
      <ComboboxInput
        id={id}
        placeholder={placeholder ?? t("time.taskPlaceholder")}
        className={className}
        aria-invalid={ariaInvalid}
      />
      <ComboboxContent>
        <ComboboxEmpty>{t("time.noTasksFound")}</ComboboxEmpty>
        <ComboboxList>
          {groups
            ? (group: TaskGroup<TaskRef | TaskRead>) => (
                <ComboboxGroup
                  key={group.value}
                  items={group.items}
                  className="not-first:mt-1"
                >
                  {/* A heading, not a choice: set apart by weight and a line. */}
                  <ComboboxLabel className="bg-popover text-heading sticky top-0 z-10 mb-0.5 border-b font-semibold">
                    {group.value}
                  </ComboboxLabel>
                  <ComboboxCollection>
                    {(task: TaskRef | TaskRead) =>
                      // A project's own group already names it.
                      item(task, !byProject.has(group))
                    }
                  </ComboboxCollection>
                </ComboboxGroup>
              )
            : (task: TaskRef | TaskRead) => item(task)}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
  if (!recent) return picker
  return (
    <div className="flex flex-col gap-2">
      <Field orientation="horizontal">
        <Checkbox
          id={`${id ?? "task"}-only-mine`}
          checked={onlyMine}
          onCheckedChange={(checked) => setOnlyMine(checked)}
        />
        <FieldLabel
          htmlFor={`${id ?? "task"}-only-mine`}
          className="font-normal"
        >
          {t("time.picker.onlyMine")}
        </FieldLabel>
      </Field>
      {picker}
    </div>
  )
}
