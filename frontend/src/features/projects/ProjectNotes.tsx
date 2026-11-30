import { useQueryClient } from "@tanstack/react-query"
import { ArchiveIcon, ChevronRightIcon, PinIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type {
  ProjectNoteRead,
  ProjectNoteUpdate,
  ProjectRead,
} from "@/api/generated/model"
import {
  getListProjectNotesQueryKey,
  useCreateProjectNote,
  useListProjectNotes,
  useUpdateProjectNote,
} from "@/api/generated/project-notes/project-notes"
import { Hint } from "@/components/Hint"
import { MarkdownEditor } from "@/components/MarkdownEditor"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/format"
import { useStoredState } from "@/lib/storedState"
import { cn } from "@/lib/utils"

/** Folded notes, by id (per browser): long ones stay out of the way. */
const FOLDED_KEY = "kapok.notes-folded"

function parseFolded(stored: unknown): string[] | undefined {
  return Array.isArray(stored) && stored.every((id) => typeof id === "string")
    ? stored
    : undefined
}

/** The project's notes ("Notizen" tab): links to its documents (Google Drive and
 *  others), contacts, agreements. Each note is its own entry with a title, pinned ones
 *  first, then the newest, so they don't run together into one long text. Saved as
 *  you leave a field, like a task's description. */
export function ProjectNotes({ project }: { project: ProjectRead }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const params = { project_id: project.id }
  const notes = useListProjectNotes(params)
  const create = useCreateProjectNote()
  const update = useUpdateProjectNote()
  const [folded, setFolded] = useStoredState<string[]>(
    FOLDED_KEY,
    [],
    parseFolded,
  )
  // The note just added: its title gets the focus.
  const [added, setAdded] = useState<string | null>(null)

  function refetch() {
    void queryClient.invalidateQueries({
      queryKey: getListProjectNotesQueryKey(params),
    })
  }

  /** Saves a change; whether it worked (a failure is shown as a toast). */
  async function change(
    note: ProjectNoteRead,
    data: ProjectNoteUpdate,
  ): Promise<boolean> {
    try {
      await update.mutateAsync({ noteId: note.id, data })
      refetch()
      return true
    } catch (error) {
      toast.error(errorMessage(error))
      return false
    }
  }

  async function add() {
    try {
      const note = await create.mutateAsync({
        data: { project_id: project.id },
      })
      // Shown at once (below the pinned ones), so typing right away lands in its title;
      // the refetch then brings the list as the server orders it.
      queryClient.setQueryData<ProjectNoteRead[]>(
        getListProjectNotesQueryKey(params),
        (current) => {
          if (!current) return [note]
          const pinned = current.filter((item) => item.pinned)
          return [...pinned, note, ...current.filter((item) => !item.pinned)]
        },
      )
      setAdded(note.id)
      refetch()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  async function archive(note: ProjectNoteRead) {
    if (!(await change(note, { archived: true }))) return
    toast.success(t("projects.notes.archived"), {
      action: {
        label: t("actions.undo"),
        onClick: () => void change(note, { archived: false }),
      },
    })
  }

  function setFold(note: ProjectNoteRead, open: boolean) {
    const others = folded.filter((id) => id !== note.id)
    setFolded(open ? others : [...others, note.id])
  }

  return (
    <section className="flex flex-col gap-4" data-feedback="project-notes">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <p className="text-muted-foreground text-sm">
          {t("projects.notes.hint")}
        </p>
        <Button
          variant="outline"
          size="sm"
          disabled={create.isPending}
          onClick={() => void add()}
        >
          <PlusIcon data-icon="inline-start" />
          {t("projects.notes.add")}
        </Button>
      </div>
      {notes.data === undefined ? (
        <Skeleton className="h-24 w-full" />
      ) : notes.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("projects.notes.empty")}
        </p>
      ) : (
        notes.data.map((note) => (
          <NoteCard
            key={note.id}
            note={note}
            open={!folded.includes(note.id)}
            onOpenChange={(open) => setFold(note, open)}
            focusTitle={note.id === added}
            // Once: after saving, the title field mounts again and mustn't take it back.
            onTitleFocused={() => setAdded(null)}
            onChange={(data) => void change(note, data)}
            onArchive={() => void archive(note)}
          />
        ))
      )}
    </section>
  )
}

function NoteCard({
  note,
  open,
  onOpenChange,
  focusTitle,
  onTitleFocused,
  onChange,
  onArchive,
}: {
  note: ProjectNoteRead
  open: boolean
  onOpenChange: (open: boolean) => void
  focusTitle: boolean
  onTitleFocused: () => void
  onChange: (data: ProjectNoteUpdate) => void
  onArchive: () => void
}) {
  const { t } = useTranslation()
  const title = note.title || t("projects.notes.untitled")
  const meta = [
    note.created_by?.name ?? t("projects.notes.moved"),
    formatDate(note.created_at),
  ].join(" · ")
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      render={
        <article
          className={cn(
            "rounded-xl border",
            note.pinned && "border-primary/40 bg-accent/30",
          )}
          aria-label={title}
        />
      }
    >
      <header className="flex items-center gap-1 px-2 pt-2">
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={
                open
                  ? t("projects.notes.fold", { title })
                  : t("projects.notes.unfold", { title })
              }
            />
          }
        >
          <ChevronRightIcon
            className={cn("transition-transform", open && "rotate-90")}
          />
        </CollapsibleTrigger>
        <Input
          // Re-mounts with the saved title, so the field never holds a stale copy.
          key={note.title}
          defaultValue={note.title}
          autoFocus={focusTitle}
          onFocus={() => {
            if (focusTitle) onTitleFocused()
          }}
          placeholder={t("projects.notes.untitled")}
          aria-label={t("projects.notes.title")}
          className="hover:border-input h-8 flex-1 border-transparent px-2 text-base font-semibold shadow-none dark:bg-transparent"
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur()
          }}
          onBlur={(event) => {
            const next = event.currentTarget.value.trim()
            if (next !== note.title) onChange({ title: next })
          }}
        />
        <span className="text-muted-foreground hidden shrink-0 px-2 text-xs sm:inline">
          {meta}
        </span>
        <Hint
          label={
            note.pinned
              ? t("projects.notes.unpinShort")
              : t("projects.notes.pinShort")
          }
        >
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={
              note.pinned
                ? t("projects.notes.unpin", { title })
                : t("projects.notes.pin", { title })
            }
            aria-pressed={note.pinned}
            className={cn(note.pinned && "text-primary")}
            onClick={() => onChange({ pinned: !note.pinned })}
          >
            <PinIcon className={cn(note.pinned && "fill-current")} />
          </Button>
        </Hint>
        <Hint label={t("projects.notes.archiveShort")}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("projects.notes.archive", { title })}
            onClick={onArchive}
          >
            <ArchiveIcon />
          </Button>
        </Hint>
      </header>
      <CollapsibleContent>
        <div className="px-1 pb-2">
          <MarkdownEditor
            value={note.body_md}
            onChange={(body_md) => {
              if (body_md !== note.body_md) onChange({ body_md })
            }}
            placeholder={t("projects.notes.placeholder")}
            aria-label={t("projects.notes.body", { title })}
          />
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
