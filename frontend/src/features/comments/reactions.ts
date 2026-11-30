import type { CommentReactionRead, ReactionEmoji } from "@/api/generated/model"

/** The reactions a message can get, in the picker's order. */
export const REACTIONS: Record<ReactionEmoji, string> = {
  thumbs_up: "👍",
  smile: "😊",
  joy: "😂",
  pray: "🙏",
  tada: "🎉",
}

export interface ReactionGroup {
  emoji: ReactionEmoji
  names: string[]
}

/** The reactions by emoji, in the picker's order, each with who reacted (oldest first). */
export function reactionGroups(
  reactions: CommentReactionRead[],
): ReactionGroup[] {
  return (Object.keys(REACTIONS) as ReactionEmoji[])
    .map((emoji) => ({
      emoji,
      names: reactions
        .filter((reaction) => reaction.emoji === emoji)
        .map((reaction) => reaction.user.name),
    }))
    .filter((group) => group.names.length > 0)
}
