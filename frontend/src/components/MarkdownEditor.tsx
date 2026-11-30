import { Image } from "@tiptap/extension-image"
import { TaskItem, TaskList } from "@tiptap/extension-list"
import { TableKit } from "@tiptap/extension-table"
import { Placeholder } from "@tiptap/extensions"
import { Markdown } from "@tiptap/markdown"
import {
  type Editor,
  EditorContent,
  useEditor,
  useEditorState,
} from "@tiptap/react"
import { StarterKit } from "@tiptap/starter-kit"
import { cn } from "cn"
import {
  BoldIcon,
  CodeIcon,
  CodeXmlIcon,
  Heading2Icon,
  Heading3Icon,
  ItalicIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  ListOrderedIcon,
  type LucideIcon,
  QuoteIcon,
  StrikethroughIcon,
} from "lucide-react"
import { useEffect, useImperativeHandle, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Hint } from "@/components/Hint"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { Toggle } from "@/components/ui/toggle"

import { ImageOpen, ImageUpload, type UploadImage } from "./imageExtensions"
import { useImageUpload } from "./useImageUpload"

/** Typography for rendered markdown (headings, lists, checklists, code, tables, quotes). */
export const proseClasses =
  "flex flex-col gap-3 text-sm leading-relaxed [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-code [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:w-full [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_ul]:list-disc [&_ul]:pl-5 [&_img]:max-h-96 [&_img]:max-w-full [&_img]:self-start [&_img]:cursor-zoom-in [&_img]:rounded-md [&_img]:border [&_img.ProseMirror-selectednode]:ring-2 [&_img.ProseMirror-selectednode]:ring-ring [&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:pl-0 [&_ul[data-type=taskList]>li]:flex [&_ul[data-type=taskList]>li]:items-start [&_ul[data-type=taskList]>li]:gap-2 [&_ul[data-type=taskList]>li>label]:mt-0.5 [&_ul[data-type=taskList]>li>div]:flex-1 [&_li[data-checked=true]>div]:text-muted-foreground [&_li[data-checked=true]>div]:line-through [&_ul[data-type=taskList]]:gap-1 [&_ul[data-type=taskList]]:flex [&_ul[data-type=taskList]]:flex-col [&_input[type=checkbox]]:accent-primary [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-muted-foreground [&_p.is-editor-empty:first-child]:before:italic [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]"

/** Everything the editor understands; all of it round-trips through markdown. With
 *  `upload`, pasted or dropped images are uploaded and go into the text. `readOnly`
 *  (text that's only shown) leaves out the empty line an editor keeps after a final
 *  list, image or code block to type into: it would appear on the first click. */
export function markdownExtensions({
  placeholder,
  checkboxLabel,
  upload,
  readOnly = false,
}: {
  placeholder?: string
  checkboxLabel?: (text: string) => string
  upload?: UploadImage
  readOnly?: boolean
} = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
      underline: false, // markdown has no underline
      trailingNode: readOnly ? false : undefined,
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
      a11y: checkboxLabel
        ? { checkboxLabel: (node) => checkboxLabel(node.textContent) }
        : undefined,
    }),
    TableKit,
    Image.configure({ HTMLAttributes: { loading: "lazy" } }),
    ImageOpen,
    ImageUpload.configure({ upload: upload ?? null }),
    Markdown,
    Placeholder.configure({ placeholder }),
  ]
}

/** The editor's markdown, minus empty checklist items: a bare `- [ ]` reads back as a bullet
 *  with the literal text "[ ]". */
export function editorMarkdown(editor: Editor): string {
  return editor
    .getMarkdown()
    .replace(/^[ \t]*[-*+] \[[ xX]\][ \t]*$\n?/gm, "")
    .trimEnd()
}

/** What a parent can do with the editor, e.g. a shortcut that jumps into it. */
export interface MarkdownEditorHandle {
  focus: () => void
}

/** Rich text stored as markdown, edited in place: formatting via toolbar, shortcuts or markdown
 *  syntax (`## `, `- `, `[ ] `). `onChange` runs when the editor loses focus after a change;
 *  Escape discards the changes. */
export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  "aria-label": ariaLabel,
  ref,
}: {
  value: string
  onChange: (markdown: string) => void
  placeholder?: string
  "aria-label"?: string
  ref?: React.Ref<MarkdownEditorHandle>
}) {
  const { t } = useTranslation()
  const [linkOpen, setLinkOpen] = useState(false)
  // The editor's callbacks are created once; refs give them the current props.
  const latest = useRef({ value, onChange })
  latest.current = { value, onChange }
  const dirty = useRef(false)
  const upload = useImageUpload()

  const editor = useEditor({
    extensions: markdownExtensions({
      upload,
      placeholder,
      checkboxLabel: (text) => t("editor.checkboxLabel", { text }),
    }),
    content: value,
    contentType: "markdown",
    editorProps: {
      attributes: {
        class: cn(proseClasses, "min-h-24 px-3 py-2 outline-none"),
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      },
      handleDOMEvents: {
        // A link opens (in a new tab) on a click while you're not writing here, or on
        // Ctrl/⌘+click; while writing, a plain click places the cursor to edit it.
        mousedown: (view, event) => {
          const link =
            event.target instanceof Element
              ? event.target.closest<HTMLAnchorElement>("a[href]")
              : null
          if (!link || event.button !== 0) return false
          if (view.hasFocus() && !event.ctrlKey && !event.metaKey) return false
          event.preventDefault()
          window.open(link.href, "_blank", "noopener,noreferrer")
          return true
        },
      },
      handleKeyDown: (_view, event) => {
        if (event.key !== "Escape") return false
        // Discard the changes: back to the saved text, and out of the editor.
        dirty.current = false
        editor.commands.setContent(latest.current.value, {
          contentType: "markdown",
          emitUpdate: false,
        })
        editor.commands.blur()
        return true
      },
    },
    onUpdate: () => {
      dirty.current = true
    },
    onBlur: ({ editor }) => {
      if (!dirty.current) return
      dirty.current = false
      latest.current.onChange(editorMarkdown(editor))
    },
  })

  useImperativeHandle(
    ref,
    () => ({ focus: () => editor.commands.focus("end") }),
    [editor],
  )

  // Show the saved text when it changes elsewhere, but never while someone is typing.
  useEffect(() => {
    if (!editor.isFocused && editorMarkdown(editor) !== value) {
      editor.commands.setContent(value, {
        contentType: "markdown",
        emitUpdate: false,
      })
    }
  }, [editor, value])

  return (
    // The toolbar floats above the top-right corner while editing (next to the section
    // heading), so showing it moves nothing.
    <div
      data-link-open={linkOpen || undefined}
      className="group/editor focus-within:border-input hover:border-input relative rounded-lg border border-transparent transition-colors"
    >
      <Toolbar editor={editor} linkOpen={linkOpen} setLinkOpen={setLinkOpen} />
      <EditorContent editor={editor} />
    </div>
  )
}

interface Format {
  name: string
  label: string
  icon: LucideIcon
  isActive: (editor: Editor) => boolean
  run: (editor: Editor) => void
}

function Toolbar({
  editor,
  linkOpen,
  setLinkOpen,
}: {
  editor: Editor
  linkOpen: boolean
  setLinkOpen: (open: boolean) => void
}) {
  const { t } = useTranslation()

  const groups: Format[][] = [
    [
      {
        name: "bold",
        label: t("editor.bold"),
        icon: BoldIcon,
        isActive: (e) => e.isActive("bold"),
        run: (e) => e.chain().focus().toggleBold().run(),
      },
      {
        name: "italic",
        label: t("editor.italic"),
        icon: ItalicIcon,
        isActive: (e) => e.isActive("italic"),
        run: (e) => e.chain().focus().toggleItalic().run(),
      },
      {
        name: "strike",
        label: t("editor.strike"),
        icon: StrikethroughIcon,
        isActive: (e) => e.isActive("strike"),
        run: (e) => e.chain().focus().toggleStrike().run(),
      },
      {
        name: "code",
        label: t("editor.code"),
        icon: CodeIcon,
        isActive: (e) => e.isActive("code"),
        run: (e) => e.chain().focus().toggleCode().run(),
      },
    ],
    [
      {
        name: "h2",
        label: t("editor.heading"),
        icon: Heading2Icon,
        isActive: (e) => e.isActive("heading", { level: 2 }),
        run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
      },
      {
        name: "h3",
        label: t("editor.subheading"),
        icon: Heading3Icon,
        isActive: (e) => e.isActive("heading", { level: 3 }),
        run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(),
      },
    ],
    [
      {
        name: "bulletList",
        label: t("editor.bulletList"),
        icon: ListIcon,
        isActive: (e) => e.isActive("bulletList"),
        run: (e) => e.chain().focus().toggleBulletList().run(),
      },
      {
        name: "orderedList",
        label: t("editor.orderedList"),
        icon: ListOrderedIcon,
        isActive: (e) => e.isActive("orderedList"),
        run: (e) => e.chain().focus().toggleOrderedList().run(),
      },
      {
        name: "taskList",
        label: t("editor.taskList"),
        icon: ListChecksIcon,
        isActive: (e) => e.isActive("taskList"),
        run: (e) => e.chain().focus().toggleTaskList().run(),
      },
    ],
    [
      {
        name: "blockquote",
        label: t("editor.quote"),
        icon: QuoteIcon,
        isActive: (e) => e.isActive("blockquote"),
        run: (e) => e.chain().focus().toggleBlockquote().run(),
      },
      {
        name: "codeBlock",
        label: t("editor.codeBlock"),
        icon: CodeXmlIcon,
        isActive: (e) => e.isActive("codeBlock"),
        run: (e) => e.chain().focus().toggleCodeBlock().run(),
      },
    ],
  ]
  const formats = groups.flat()

  // Re-renders the toolbar only when an active state changes, not on every keystroke.
  const active = useEditorState({
    editor,
    selector: ({ editor }): Record<string, boolean> => ({
      ...Object.fromEntries(formats.map((f) => [f.name, f.isActive(editor)])),
      link: editor.isActive("link"),
    }),
  })

  return (
    <div
      role="toolbar"
      aria-label={t("editor.toolbar")}
      className="pointer-events-none absolute right-0 bottom-full mb-1 flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/editor:pointer-events-auto group-focus-within/editor:opacity-100 group-data-link-open/editor:pointer-events-auto group-data-link-open/editor:opacity-100"
      // Keeps the focus (and selection) in the text while clicking buttons.
      onMouseDown={(event) => event.preventDefault()}
    >
      {groups.map((group, index) => (
        <div
          key={group.map((format) => format.name).join()}
          className="flex items-center gap-0.5"
        >
          {index > 0 && (
            <Separator orientation="vertical" className="mx-1 h-4" />
          )}
          {group.map((format) => (
            <Hint key={format.name} label={format.label}>
              <Toggle
                size="sm"
                aria-label={format.label}
                pressed={active[format.name] ?? false}
                onPressedChange={() => format.run(editor)}
              >
                <format.icon />
              </Toggle>
            </Hint>
          ))}
        </div>
      ))}
      <Separator orientation="vertical" className="mx-1 h-4" />
      <LinkButton
        editor={editor}
        active={active.link ?? false}
        open={linkOpen}
        onOpenChange={setLinkOpen}
      />
    </div>
  )
}

function LinkButton({
  editor,
  active,
  open,
  onOpenChange,
}: {
  editor: Editor
  active: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [href, setHref] = useState("")

  function apply(url: string) {
    const chain = editor.chain().focus().extendMarkRange("link")
    if (url.trim()) chain.setLink({ href: url.trim() }).run()
    else chain.unsetLink().run()
    onOpenChange(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setHref(editor.getAttributes("link").href ?? "")
        onOpenChange(next)
      }}
    >
      <Hint label={t("editor.link")}>
        <PopoverTrigger
          render={
            <Toggle size="sm" aria-label={t("editor.link")} pressed={active} />
          }
        >
          <LinkIcon />
        </PopoverTrigger>
      </Hint>
      <PopoverContent className="w-80">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            apply(href)
          }}
        >
          <Input
            value={href}
            onChange={(event) => setHref(event.target.value)}
            placeholder={t("editor.linkPlaceholder")}
            aria-label={t("editor.linkUrl")}
            autoFocus
          />
          {active && (
            <Button type="button" variant="ghost" onClick={() => apply("")}>
              {t("editor.unlink")}
            </Button>
          )}
          <Button type="submit">{t("editor.applyLink")}</Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
