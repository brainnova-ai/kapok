import { Mention, type MentionNodeAttrs } from "@tiptap/extension-mention"
import type { SuggestionOptions } from "@tiptap/suggestion"
import { cn } from "cn"

export interface MentionItem {
  id: string
  label: string
}

export type MentionSuggestion = Omit<
  SuggestionOptions<MentionItem, MentionNodeAttrs>,
  "editor"
>

// Written out so Tailwind sees the classes.
const mentionClasses =
  "rounded-sm px-0.5 font-medium text-primary bg-primary/10"
const ownMentionClasses = "text-foreground bg-cta/25"

/** @-mentions; stored in markdown as [@ id="…" label="Anna"] (the backend reads the ids).
 *  Mentions of `meId` stand out. Pass `suggestion` where people can type them. */
export function mentionExtension({
  meId,
  suggestion,
}: {
  meId?: string
  suggestion?: MentionSuggestion
}) {
  return Mention.configure({
    renderHTML: ({ node }) => [
      "span",
      {
        "data-type": "mention",
        "data-id": node.attrs.id,
        class: cn(mentionClasses, node.attrs.id === meId && ownMentionClasses),
      },
      `@${node.attrs.label ?? ""}`,
    ],
    ...(suggestion ? { suggestion } : {}),
  })
}
