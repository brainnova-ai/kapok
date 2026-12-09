import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { TaskRead } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { useListTasks } from "@/api/generated/tasks/tasks"
import { useBookJourFixe } from "@/api/generated/time-entries/time-entries"
import { invalidateTables } from "@/api/liveUpdates"
import { Hint } from "@/components/Hint"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { DatePicker } from "@/features/tasks/DatePicker"
import { openStatuses } from "@/features/tasks/status"
import { today } from "@/lib/dates"
import { formatDuration, parseDuration } from "@/lib/format"
import { compareText } from "@/lib/sorting"
import { useStoredState } from "@/lib/storedState"

// As a time entry: at most a day.
const MAX_MINUTES = 24 * 60

export interface JourFixeRow {
  task: TaskRead
  /** "ACME › Website", plus the retainer (or task) it goes to when not the project's own. */
  label: string
}

const keyNumber = (task: TaskRead) => Number(task.key.split("-").pop())
/** A retainer switched on itself, rather than a task called "Jour fixe". */
const isRetainer = (task: TaskRead) => task.title.toLowerCase() !== "jour fixe"

/** Which of a project's jour fixe tasks to book on: a retainer's (its "Jour fixe"
 *  subtask, or the retainer switched on itself) before the project's own, the newest
 *  first. The finished retainers' ones aren't listed at all. */
function current(tasks: TaskRead[]): TaskRead {
  const rank = (task: TaskRead) => (task.parent ? 2 : isRetainer(task) ? 1 : 0)
  return [...tasks].sort(
    (a, b) => rank(b) - rank(a) || keyNumber(b) - keyNumber(a),
  )[0] as TaskRead
}

/** The rows of a project: its current jour fixe task and, when that is a retainer's,
 *  the project's own "Jour fixe" too (for a meeting about the project as a whole).
 *  Older open retainers stay out. */
function projectTasks(tasks: TaskRead[]): TaskRead[] {
  const first = current(tasks)
  const own = tasks.filter(
    (task) => task !== first && !task.parent && !isRetainer(task),
  )
  return [first, ...own]
}

/** The rows to share on, by customer, project and retainer. */
export function jourFixeRows(
  tasks: TaskRead[],
  customerOf: (projectId: string) => string | null,
): JourFixeRow[] {
  const perProject = new Map<string, TaskRead[]>()
  for (const task of tasks)
    perProject.set(task.project.id, [
      ...(perProject.get(task.project.id) ?? []),
      task,
    ])
  return [...perProject.values()]
    .flatMap(projectTasks)
    .map((task) => {
      const customer = customerOf(task.project.id)
      const where =
        customer && customer !== task.project.name
          ? `${customer} › ${task.project.name}`
          : task.project.name
      const retainer =
        task.parent?.title ?? (isRetainer(task) ? task.title : null)
      return { task, label: retainer ? `${where} › ${retainer}` : where }
    })
    .sort((a, b) => compareText(a.label, b.label))
}

/** What the split adds up to, and what's left of the total. */
export function jourFixeSplit(
  total: number | null,
  parts: (number | null)[],
): { split: number; rest: number; over: boolean } {
  const split = parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
  const rest = (total ?? 0) - split
  return { split, rest, over: rest < 0 }
}

function minutes(text: string | undefined): number | null {
  const value = parseDuration(text ?? "")
  return value !== null && Number.isFinite(value) && value > 0 ? value : null
}

/** A jour fixe (meeting) split across projects: its whole length, then each project's
 *  share on its "Jour fixe" task (or a retainer switched on for it). The shares can't add
 *  up to more than the whole; what's left goes, after asking, to the rest task (by
 *  default Intern's). Saved as your own entries without a note. */
export function JourFixeDialog({
  open,
  onOpenChange,
  workDate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workDate?: string
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("jourFixe.title")}</DialogTitle>
          <DialogDescription>{t("jourFixe.description")}</DialogDescription>
        </DialogHeader>
        {open && (
          <JourFixeForm
            workDate={workDate}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function JourFixeForm({
  workDate,
  onDone,
}: {
  workDate?: string
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const tasks = useListTasks({
    jour_fixe: true,
    status: openStatuses,
  })
  const projects = useListProjects()
  const book = useBookJourFixe()
  const [day, setDay] = useState(workDate ?? today())
  const [totalText, setTotalText] = useState("")
  const [shares, setShares] = useState<Record<string, string>>({})
  const [filter, setFilter] = useState("")
  const [restTaskId, setRestTaskId] = useStoredState<string | null>(
    "kapok.jour-fixe-rest",
    null,
    (stored) => (typeof stored === "string" ? stored : undefined),
  )
  const [confirming, setConfirming] = useState(false)
  const [tried, setTried] = useState(false)

  const rows = jourFixeRows(
    tasks.data ?? [],
    (projectId) =>
      projects.data?.find((project) => project.id === projectId)?.customer
        ?.name ?? null,
  )
  // The rest goes to Intern's jour fixe unless another was picked before.
  const restRow =
    rows.find((row) => row.task.id === restTaskId) ??
    rows.find((row) => row.task.project.name.toLowerCase() === "intern") ??
    rows[0]
  const total = minutes(totalText)
  const totalInvalid =
    totalText !== "" && (total === null || total > MAX_MINUTES)
  const partOf = (row: JourFixeRow) => minutes(shares[row.task.id])
  const invalidShare = rows.some(
    (row) => (shares[row.task.id] ?? "") !== "" && partOf(row) === null,
  )
  const { split, rest, over } = jourFixeSplit(total, rows.map(partOf))
  const shown = rows.filter((row) =>
    row.label.toLowerCase().includes(filter.trim().toLowerCase()),
  )

  async function save() {
    if (total === null) return
    try {
      await book.mutateAsync({
        data: {
          work_date: day,
          total_minutes: total,
          parts: rows
            .map((row) => ({
              task_id: row.task.id,
              duration_minutes: partOf(row) ?? 0,
            }))
            .filter((part) => part.duration_minutes > 0),
          rest_task_id: rest > 0 ? (restRow?.task.id ?? null) : null,
        },
      })
      void invalidateTables(queryClient, ["time_entries"])
      toast.success(t("jourFixe.saved", { total: formatDuration(total) }))
      onDone()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  function submit() {
    setTried(true)
    if (total === null || totalInvalid || invalidShare || over) return
    // Something left: say where it goes before booking.
    if (rest > 0) setConfirming(true)
    else void save()
  }

  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>{t("time.fields.date")}</FieldLabel>
          <DatePicker
            label={t("time.fields.date")}
            value={day}
            onChange={(value) => {
              if (value) setDay(value)
            }}
          />
        </Field>
        <Field data-invalid={totalInvalid || (tried && total === null)}>
          <FieldLabel htmlFor="jour-fixe-total">
            {t("jourFixe.total")}
          </FieldLabel>
          <Input
            id="jour-fixe-total"
            value={totalText}
            placeholder={t("jourFixe.totalPlaceholder")}
            onChange={(event) => setTotalText(event.target.value)}
            aria-invalid={totalInvalid || (tried && total === null)}
            autoFocus
          />
          {(totalInvalid || (tried && total === null)) && (
            <FieldError>{t("jourFixe.totalRequired")}</FieldError>
          )}
        </Field>
      </div>

      <Field className="min-w-0">
        <div className="flex items-center justify-between gap-2">
          <FieldLabel htmlFor="jour-fixe-filter">
            {t("jourFixe.projects")}
          </FieldLabel>
          <span
            className={
              over
                ? "text-destructive font-mono text-xs"
                : "text-muted-foreground font-mono text-xs"
            }
          >
            {t("jourFixe.split", {
              split: formatDuration(split),
              total: formatDuration(total ?? 0),
            })}
          </span>
        </div>
        <Input
          id="jour-fixe-filter"
          value={filter}
          placeholder={t("jourFixe.filter")}
          onChange={(event) => setFilter(event.target.value)}
        />
        <div className="max-h-72 min-w-0 overflow-x-hidden overflow-y-auto rounded-md border">
          {tasks.isPending ? (
            <Skeleton className="m-2 h-24" />
          ) : shown.length === 0 ? (
            <p className="text-muted-foreground p-3 text-sm">
              {t("jourFixe.none")}
            </p>
          ) : (
            <ul className="divide-y">
              {shown.map((row) => {
                const text = shares[row.task.id] ?? ""
                const invalid = text !== "" && partOf(row) === null
                return (
                  <li
                    key={row.task.id}
                    className="flex min-w-0 items-center gap-3 px-3 py-1.5"
                  >
                    <Hint label={row.label} whenCut>
                      <label
                        htmlFor={`jour-fixe-${row.task.id}`}
                        className="min-w-0 flex-1 truncate text-sm"
                      >
                        {row.label}
                      </label>
                    </Hint>
                    <Input
                      id={`jour-fixe-${row.task.id}`}
                      value={text}
                      placeholder="0:00"
                      className="h-7 w-20 text-right"
                      aria-invalid={invalid}
                      onChange={(event) =>
                        setShares((current) => ({
                          ...current,
                          [row.task.id]: event.target.value,
                        }))
                      }
                    />
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        {over ? (
          <FieldError>
            {t("jourFixe.over", {
              split: formatDuration(split),
              total: formatDuration(total ?? 0),
            })}
          </FieldError>
        ) : total !== null && rest > 0 && restRow ? (
          <FieldDescription>
            {t("jourFixe.hintRest", {
              rest: formatDuration(rest),
              task: restRow.label,
            })}
          </FieldDescription>
        ) : (
          <FieldDescription>{t("jourFixe.hint")}</FieldDescription>
        )}
      </Field>

      {restRow && (
        <Field>
          <FieldLabel htmlFor="jour-fixe-rest">
            {t("jourFixe.restTo")}
          </FieldLabel>
          <Select
            items={rows.map((row) => ({
              value: row.task.id,
              label: row.label,
            }))}
            value={restRow.task.id}
            onValueChange={(value) => {
              if (value) setRestTaskId(value)
            }}
          >
            <SelectTrigger id="jour-fixe-rest" size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {rows.map((row) => (
                <SelectItem key={row.task.id} value={row.task.id}>
                  {row.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      <DialogFooter>
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <Button type="submit" disabled={book.isPending || over}>
          {t("jourFixe.save")}
        </Button>
      </DialogFooter>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("jourFixe.confirm.title", {
                split: formatDuration(split),
                total: formatDuration(total ?? 0),
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("jourFixe.confirm.description", {
                rest: formatDuration(rest),
                task: restRow?.label ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("jourFixe.confirm.back")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false)
                void save()
              }}
            >
              {t("jourFixe.save")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  )
}
