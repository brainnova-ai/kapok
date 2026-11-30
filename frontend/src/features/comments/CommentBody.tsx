import { EditorContent, useEditor } from "@tiptap/react"

import { useGetMe } from "@/api/generated/users/users"
import { markdownExtensions, proseClasses } from "@/components/MarkdownEditor"

import { mentionExtension } from "./mention"

/** A comment's markdown, rendered read-only by the same extensions that wrote it. */
export function CommentBody({ markdown }: { markdown: string }) {
  const me = useGetMe()
  const meId = me.data?.id

  const editor = useEditor(
    {
      editable: false,
      extensions: [
        ...markdownExtensions({ readOnly: true }),
        mentionExtension({ meId }),
      ],
      content: markdown,
      contentType: "markdown",
      editorProps: { attributes: { class: proseClasses } },
    },
    [markdown, meId],
  )

  return <EditorContent editor={editor} />
}
