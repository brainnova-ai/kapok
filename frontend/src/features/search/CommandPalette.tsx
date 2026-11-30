import { keepPreviousData } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  BuildingIcon,
  FolderKanbanIcon,
  ListChecksIcon,
  type LucideIcon,
  PlusIcon,
  TimerIcon,
  UserRoundIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type { TaskHit, TaskRef } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { useSearchEverything } from "@/api/generated/search/search"
import { useListTasks } from "@/api/generated/tasks/tasks"
import { useGetMe } from "@/api/generated/users/users"
import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { isFauliQuery, useFauliWave } from "@/features/mascot/KapokEgg"
import { useMascot } from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"
import { ProjectDot } from "@/features/projects/color"
import { StatusIcon } from "@/features/tasks/status"
import { useTaskMutations } from "@/features/tasks/useTaskMutations"
import { OPEN_STATUSES } from "@/features/time/TaskPicker"
import { TimeEntryFormDialog } from "@/features/time/TimeEntryFormDialog"
import { useTimer } from "@/features/time/useTimeMutations"
import { sortByName } from "@/lib/sidebarProjects"

import {
  type Filter,
  type PaletteProject,
  paletteMessage,
  paletteStartStep,
  previousStep,
  ROOT,
  type Step,
  searchParams,
  setPaletteOpen,
  shownKinds,
  suggestedTasks,
  suggestsMyTasks,
  toggled,
  useDebounced,
  usePaletteOpen,
} from "./palette"
import { SearchNoResults } from "./SearchNoResults"

/** Ctrl+K / ⌘K: finds tasks (also by key, description and comments), projects and
 *  customers, narrowed by filters, and starts a timer (also from the timer button in the
 *  top bar), logs time or creates a task. */
export function CommandPalette() {
  const { t } = useTranslation()
  const open = usePaletteOpen()
  const navigate = useNavigate()
  const [step, setStep] = useState<Step>(ROOT)
  const [input, setInput] = useState("")
  // "Zeit eintragen" opens the time entry dialog itself, with its task picker (grouped,
  // "only mine"), instead of a task search here.
  const [logging, setLogging] = useState(false)
  // Kept between openings: whoever filters for their own tasks usually wants that again.
  const [filters, setFilters] = useState<ReadonlySet<Filter>>(new Set())
  const { startTimer } = useTimer()
  const { createTask } = useTaskMutations()

  const typed = input.trim()
  const query = useDebounced(typed, 150)
  const searching = step.kind !== "newTaskTitle" && query.length >= 2
  const results = useSearchEverything(searchParams(step, query, filters), {
    query: { enabled: open && searching, placeholderData: keepPreviousData },
  })
  const hits = searching ? results.data : undefined
  // Before the search starts, a timer or a time entry offers your own open tasks.
  const me = useGetMe()
  const suggesting = suggestsMyTasks(step, typed)
  // A new task's project: all of them before anything is typed, so a click is enough.
  const pickingProject = step.kind === "newTask" && typed.length < 2
  const allProjects = useListProjects(undefined, {
    query: { enabled: open && pickingProject },
  })
  const myTasks = useListTasks(
    { assignee_id: me.data ? [me.data.id] : [], status: OPEN_STATUSES },
    { query: { enabled: open && suggesting && me.data !== undefined } },
  )
  // Easter egg: searching "fauli" offers a wave.
  const { showAmbient } = useMascot()
  const fauliWave = useFauliWave()
  const fauliEgg = showAmbient && step.kind === "root" && isFauliQuery(typed)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Chrome's autofill sends keydowns without a key, despite the type.
      if (
        event.key?.toLowerCase() === "k" &&
        (event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault()
        setPaletteOpen(!open)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open])

  // However it closes (Escape, Ctrl+K, a click outside or a choice), it opens at the start,
  // or at the step a shortcut asked for.
  useEffect(() => {
    if (open) {
      const start = paletteStartStep()
      if (start.kind === "log") {
        setPaletteOpen(false)
        setLogging(true)
      } else {
        setStep(start)
      }
    } else {
      setStep(ROOT)
      setInput("")
    }
  }, [open])

  // The field keeps the focus from step to step, also after a choice made with the mouse.
  const inputRef = useRef<HTMLInputElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: refocus on every step
  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open, step])

  function goTo(next: Step) {
    if (next.kind === "log") {
      close()
      setLogging(true)
      return
    }
    setStep(next)
    setInput("")
  }

  function close() {
    setPaletteOpen(false)
  }

  function openTask(task: TaskRef) {
    close()
    void navigate({ to: "/tasks/$taskKey", params: { taskKey: task.key } })
  }

  async function onTask(hit: TaskHit) {
    if (step.kind === "timer") {
      close()
      if (await startTimer(hit.task.id)) {
        toast.success(t("search.timerStarted", { key: hit.task.key }))
      }
    } else {
      openTask(hit.task)
    }
  }

  async function addTask(project: PaletteProject, title: string) {
    close()
    const created = await createTask({ project_id: project.id, title })
    // Straight to the new task, to fill in the rest.
    if (created) openTask(created)
  }

  const filterItems: { filter: Filter; label: string; icon: LucideIcon }[] = [
    { filter: "mine", label: t("search.filters.mine"), icon: UserRoundIcon },
    { filter: "tasks", label: t("search.groups.tasks"), icon: ListChecksIcon },
    {
      filter: "projects",
      label: t("search.groups.projects"),
      icon: FolderKanbanIcon,
    },
    {
      filter: "customers",
      label: t("search.groups.customers"),
      icon: BuildingIcon,
    },
  ]
  // "Timer starten" isn't offered here for now (nobody used it); the shortcut T
  // still starts one through this palette.
  const actions: { step: Step; label: string; icon: LucideIcon }[] = [
    { step: { kind: "log" }, label: t("search.actions.log"), icon: TimerIcon },
    {
      step: { kind: "newTask" },
      label: t("search.actions.newTask"),
      icon: PlusIcon,
    },
  ]
  const shownActions =
    step.kind === "root"
      ? actions.filter((action) =>
          action.label.toLowerCase().includes(typed.toLowerCase()),
        )
      : []

  const placeholder =
    step.kind === "timer"
      ? t("search.placeholders.timer")
      : step.kind === "log"
        ? t("search.placeholders.log")
        : step.kind === "newTask"
          ? t("search.placeholders.newTask")
          : step.kind === "newTaskTitle"
            ? t("search.placeholders.newTaskTitle", {
                project: step.project.name,
              })
            : t("search.placeholders.root")

  const kinds = shownKinds(step, filters)
  const tasks = suggesting
    ? suggestedTasks(myTasks.data ?? [])
    : (kinds.has("tasks") && hits?.tasks) || []
  const projects: PaletteProject[] = pickingProject
    ? sortByName(allProjects.data ?? []).filter(
        (project) => !project.is_template,
      )
    : (kinds.has("projects") && hits?.projects) || []
  const customers = (kinds.has("customers") && hits?.customers) || []
  const message = paletteMessage({
    step,
    typed,
    query,
    waiting: results.isPending || results.isPlaceholderData,
    listed:
      shownActions.length +
      tasks.length +
      projects.length +
      customers.length +
      (fauliEgg ? 1 : 0),
  })

  const filterGroup = step.kind === "root" && (
    <CommandGroup heading={t("search.groups.filters")}>
      {filterItems.map((item) => {
        const active = filters.has(item.filter)
        return (
          <CommandItem
            key={item.filter}
            value={`filter:${item.filter}`}
            data-checked={active}
            onSelect={() =>
              setFilters((current) => toggled(current, item.filter))
            }
          >
            <item.icon />
            {item.label}
            {active && (
              <span className="sr-only">{t("search.filters.active")}</span>
            )}
          </CommandItem>
        )
      })}
    </CommandGroup>
  )

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={setPaletteOpen}
        title={t("search.title")}
        description={t("search.description")}
      >
        <Command
          shouldFilter={false}
          onKeyDown={(event) => {
            // Backspace in an empty field goes back one step.
            if (
              event.key === "Backspace" &&
              input === "" &&
              step.kind !== "root"
            ) {
              event.preventDefault()
              goTo(previousStep(step))
            }
          }}
        >
          <CommandInput
            ref={inputRef}
            value={input}
            onValueChange={setInput}
            placeholder={placeholder}
          />
          <CommandList>
            {step.kind === "newTaskTitle" ? (
              typed !== "" && (
                <CommandGroup>
                  <CommandItem
                    value="create"
                    onSelect={() => void addTask(step.project, typed)}
                  >
                    <PlusIcon />
                    {t("search.createTask", {
                      title: typed,
                      project: step.project.name,
                    })}
                  </CommandItem>
                </CommandGroup>
              )
            ) : (
              <>
                {/* Filters first while nothing is typed, after the results otherwise. */}
                {typed === "" && filterGroup}
                {shownActions.length > 0 && (
                  <CommandGroup heading={t("search.groups.actions")}>
                    {shownActions.map((action) => (
                      <CommandItem
                        key={action.step.kind}
                        value={`action:${action.step.kind}`}
                        onSelect={() => goTo(action.step)}
                      >
                        <action.icon />
                        {action.label}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                {fauliEgg && (
                  <CommandGroup>
                    <CommandItem
                      value="fauli"
                      onSelect={() => {
                        close()
                        fauliWave()
                      }}
                    >
                      <Sloth pose="face" scale={2} decorative />
                      {t("mascot.egg.wavesBack")}
                    </CommandItem>
                  </CommandGroup>
                )}
                {/* Not CommandEmpty: that only shows without any item, and the filters
                    are always there at the start. */}
                {message === "empty" && !results.isError ? (
                  <SearchNoResults query={query} />
                ) : (
                  message && (
                    <div role="status" className="py-6 text-center text-sm">
                      {message === "loading"
                        ? t("search.loading")
                        : message === "empty"
                          ? t("search.empty")
                          : t("search.typeToSearch")}
                    </div>
                  )
                )}
                {tasks.length > 0 && (
                  <CommandGroup
                    heading={
                      suggesting
                        ? t("search.groups.myOpenTasks")
                        : t("search.groups.tasks")
                    }
                  >
                    {tasks.map((hit) => (
                      <TaskItem
                        key={hit.task.id}
                        hit={hit}
                        onSelect={() => void onTask(hit)}
                      />
                    ))}
                  </CommandGroup>
                )}
                {projects.length > 0 && (
                  <CommandGroup heading={t("search.groups.projects")}>
                    {projects.map((project) => (
                      <CommandItem
                        key={project.id}
                        value={`project:${project.id}`}
                        onSelect={() => {
                          if (step.kind === "newTask") {
                            goTo({ kind: "newTaskTitle", project })
                            return
                          }
                          close()
                          void navigate({
                            to: "/projects/$projectKey",
                            params: { projectKey: project.key },
                          })
                        }}
                      >
                        <ProjectDot color={project.color} />
                        <span className="truncate">{project.name}</span>
                        <span className="text-muted-foreground ml-auto shrink-0 text-xs">
                          {project.customer?.name}
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                {customers.length > 0 && (
                  <CommandGroup heading={t("search.groups.customers")}>
                    {customers.map((customer) => (
                      <CommandItem
                        key={customer.id}
                        value={`customer:${customer.id}`}
                        onSelect={() => {
                          close()
                          void navigate({
                            to: "/projects",
                            search: { customer: customer.id },
                          })
                        }}
                      >
                        <BuildingIcon />
                        {customer.name}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                {typed !== "" && filterGroup}
              </>
            )}
          </CommandList>
        </Command>
      </CommandDialog>
      <TimeEntryFormDialog open={logging} onOpenChange={setLogging} />
    </>
  )
}

function TaskItem({ hit, onSelect }: { hit: TaskHit; onSelect: () => void }) {
  const { t } = useTranslation()
  const where =
    hit.matched === "comment"
      ? t("search.inComment")
      : hit.matched === "description"
        ? t("search.inDescription")
        : null

  return (
    <CommandItem value={`task:${hit.task.id}`} onSelect={onSelect}>
      <StatusIcon status={hit.status} />
      <span className="flex min-w-0 flex-1 flex-col">
        {/* The parent tells apart tasks with the same title ("Vertrieb › Meetings"). */}
        <span className="truncate">
          {hit.parent && (
            <span className="text-muted-foreground">{hit.parent.title} › </span>
          )}
          {hit.task.title}
        </span>
        {where && hit.snippet && (
          <span className="text-muted-foreground truncate text-xs">
            {where}: {hit.snippet}
          </span>
        )}
      </span>
      <span className="text-muted-foreground ml-auto flex max-w-[40%] shrink-0 items-center gap-1.5 text-xs">
        <ProjectDot color={hit.project.color} className="size-1.5" />
        <span className="truncate">{hit.project.name}</span>
      </span>
    </CommandItem>
  )
}
