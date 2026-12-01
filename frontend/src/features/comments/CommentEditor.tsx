import type { MentionNodeAttrs } from "@tiptap/extension-mention"
import { type Editor, EditorContent, useEditor } from "@tiptap/react"
import type { SuggestionProps } from "@tiptap/suggestion"
import { cn } from "cn"
import {
  ArrowBigUpIcon,
  CornerDownLeftIcon,
  SendHorizontalIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import type { UserRead } from "@/api/generated/model"
import { useGetMe, useListUsers } from "@/api/generated/users/users"
import {
  editorMarkdown,
  markdownExtensions,
  proseClasses,
} from "@/components/MarkdownEditor"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupText,
} from "@/components/ui/input-group"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Popover, PopoverContent } from "@/components/ui/popover"
import { useImageUpload } from "@/components/useImageUpload"
import { UserAvatar } from "@/features/tasks/Assignees"

import { type MentionItem, mentionExtension } from "./mention"

const MAX_SUGGESTIONS = 8

interface SuggestionState {
  users: UserRead[]
  index: number
  select: (user: UserRead) => void
  rect: () => DOMRect | null
}

/** People matching what was typed after "@": by name or email, accents ignored. */
export function matchUsers(users: UserRead[], query: string): UserRead[] {
  const fold = (text: string) =>
    text
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
  const q = fold(query.trim())
  return users
    .filter(
      (user) => fold(user.name).includes(q) || fold(user.email).includes(q),
    )
    .slice(0, MAX_SUGGESTIONS)
}

/** What Enter does in a plain editor (new list item, new line of code, new paragraph);
 *  here it is Shift+Enter, because Enter sends. */
function newLine(editor: Editor) {
  editor
    .chain()
    .first(({ commands }) => [
      () => commands.newlineInCode(),
      () => commands.splitListItem("taskItem"),
      () => commands.splitListItem("listItem"),
      () => commands.splitBlock(),
    ])
    .scrollIntoView()
    .run()
}

/** Writes a comment: markdown shortcuts, "@" to mention someone, Enter sends,
 *  Shift+Enter starts a new line.
 *  `onSubmit` returns whether it was saved; only then is the editor cleared. */
export function CommentEditor({
  initialValue = "",
  onSubmit,
  onCancel,
  placeholder,
  submitLabel,
  autoFocus = false,
  quote,
  focusKey = null,
}: {
  /** Shown above the text, e.g. the message being answered. */
  quote?: ReactNode
  /** Puts the cursor in the box whenever it changes to a value (e.g. on "Reply"). */
  focusKey?: string | null
  initialValue?: string
  onSubmit: (markdown: string) => Promise<boolean>
  onCancel?: () => void
  placeholder: string
  submitLabel: string
  autoFocus?: boolean
}) {
  const { t } = useTranslation()
  const me = useGetMe()
  const users = useListUsers()
  const [empty, setEmpty] = useState(initialValue.trim() === "")
  const [sending, setSending] = useState(false)
  const [suggestion, setSuggestion] = useState<SuggestionState | null>(null)
  const upload = useImageUpload()

  // Tiptap keeps the callbacks it was created with; refs give them current values.
  const latest = useRef({
    users: [] as UserRead[],
    meId: "",
    suggestion,
    submit,
  })
  latest.current = {
    users: users.data ?? [],
    meId: me.data?.id ?? "",
    suggestion,
    submit,
  }

  const editor = useEditor({
    autofocus: autoFocus ? "end" : false,
    extensions: [
      ...markdownExtensions({ placeholder, upload }),
      mentionExtension({
        suggestion: {
          items: ({ query }) =>
            matchUsers(
              latest.current.users.filter((u) => u.id !== latest.current.meId),
              query,
            ).map((user) => ({ id: user.id, label: user.name })),
          render: () => {
            const show = (
              props: SuggestionProps<MentionItem, MentionNodeAttrs>,
            ) => {
              const byId = new Map(latest.current.users.map((u) => [u.id, u]))
              setSuggestion((previous) => ({
                users: props.items.flatMap((item) => byId.get(item.id) ?? []),
                index: Math.min(
                  previous?.index ?? 0,
                  Math.max(props.items.length - 1, 0),
                ),
                select: (user) =>
                  props.command({ id: user.id, label: user.name }),
                rect: () => props.clientRect?.() ?? null,
              }))
            }
            return {
              onStart: show,
              onUpdate: show,
              onExit: () => setSuggestion(null),
              onKeyDown: ({ event }) => {
                const current = latest.current.suggestion
                if (current === null) return false
                if (event.key === "Escape") {
                  setSuggestion(null)
                  return true
                }
                if (current.users.length === 0) return false
                const count = current.users.length
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  const step = event.key === "ArrowDown" ? 1 : -1
                  setSuggestion({
                    ...current,
                    index: (current.index + step + count) % count,
                  })
                  return true
                }
                if (event.key === "Enter" || event.key === "Tab") {
                  const user = current.users[current.index]
                  if (user) current.select(user)
                  return true
                }
                return false
              },
            }
          },
        },
      }),
    ],
    content: initialValue,
    contentType: "markdown",
    editorProps: {
      attributes: {
        class: cn(
          proseClasses,
          "max-h-80 min-h-16 overflow-y-auto px-2.5 py-2 outline-none",
        ),
        "data-slot": "input-group-control",
        "aria-label": placeholder,
      },
      handleKeyDown: (_view, event) => {
        if (event.key === "Enter" && !event.isComposing) {
          // An open "@" list picks the highlighted person.
          if ((latest.current.suggestion?.users.length ?? 0) > 0) return false
          if (event.shiftKey) {
            newLine(editor)
            return true
          }
          // Code needs line breaks; Enter keeps its usual meaning there.
          if (editor.isActive("codeBlock")) return false
          void latest.current.submit()
          return true
        }
        if (
          event.key === "Escape" &&
          onCancel &&
          latest.current.suggestion === null
        ) {
          onCancel()
          return true
        }
        return false
      },
    },
    onUpdate: ({ editor }) => setEmpty(editorMarkdown(editor).trim() === ""),
  })

  useEffect(() => {
    if (focusKey !== null) editor.commands.focus("end")
  }, [focusKey, editor])

  async function submit() {
    const markdown = editorMarkdown(editor).trim()
    if (!markdown || sending) return
    setSending(true)
    try {
      if (await onSubmit(markdown)) {
        editor.commands.clearContent(true)
      }
    } finally {
      setSending(false)
    }
  }

  const open = suggestion !== null && suggestion.users.length > 0

  return (
    <>
      <InputGroup className="h-auto flex-col">
        {quote && (
          <InputGroupAddon align="block-start" className="pb-0">
            {quote}
          </InputGroupAddon>
        )}
        <EditorContent editor={editor} className="w-full" />
        <InputGroupAddon align="block-end">
          <InputGroupText className="text-xs font-normal">
            <Kbd>
              <CornerDownLeftIcon />
              <span className="sr-only">{t("comments.enterKey")}</span>
            </Kbd>
            <span>{t("comments.sendHint")}</span>
            <KbdGroup className="ml-2">
              <Kbd>
                <ArrowBigUpIcon />
                <span className="sr-only">{t("comments.shiftKey")}</span>
              </Kbd>
              <Kbd>
                <CornerDownLeftIcon />
                <span className="sr-only">{t("comments.enterKey")}</span>
              </Kbd>
            </KbdGroup>
            <span>{t("comments.newLineHint")}</span>
          </InputGroupText>
          <div className="ml-auto flex items-center gap-1">
            {onCancel && (
              <InputGroupButton size="sm" onClick={onCancel}>
                {t("actions.cancel")}
              </InputGroupButton>
            )}
            <InputGroupButton
              size="sm"
              variant="default"
              // Not `disabled`: InputGroup greys out entirely when any child is disabled.
              aria-disabled={empty || sending}
              className="aria-disabled:opacity-50"
              onClick={() => void submit()}
            >
              {submitLabel}
              {!onCancel && <SendHorizontalIcon />}
            </InputGroupButton>
          </div>
        </InputGroupAddon>
      </InputGroup>
      <Popover open={open}>
        <PopoverContent
          anchor={{
            getBoundingClientRect: () => suggestion?.rect() ?? new DOMRect(),
          }}
          align="start"
          initialFocus={false}
          finalFocus={false}
          className="w-64 gap-0 p-1"
          // Keeps the focus (and the typed "@query") in the editor.
          onMouseDown={(event) => event.preventDefault()}
        >
          {/* The keyboard stays in the editor (arrows, Enter, Tab), which drives this list. */}
          <div role="listbox" aria-label={t("comments.mentionSomeone")}>
            {suggestion?.users.map((user, index) => (
              <div
                key={user.id}
                role="option"
                tabIndex={-1}
                aria-selected={index === suggestion.index}
                className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
                onMouseEnter={() => setSuggestion({ ...suggestion, index })}
                onClick={() => suggestion.select(user)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") suggestion.select(user)
                }}
              >
                <UserAvatar user={user} className="size-5" />
                <span className="truncate">{user.name}</span>
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}
