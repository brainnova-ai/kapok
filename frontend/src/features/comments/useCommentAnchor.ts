import { useLocation } from "@tanstack/react-router"
import { useEffect, useRef } from "react"

const PREFIX = "comment-"

/** The element id of a comment, for links like `/tasks/X#comment-<id>`. */
export function commentAnchor(commentId: string): string {
  return `${PREFIX}${commentId}`
}

/** Scrolls the comment named in the URL's hash into view once the comments have
 *  rendered (the router tries on navigation, but they are still loading then).
 *  Returns whether the URL names a comment. */
export function useCommentAnchor(ready: boolean): boolean {
  const hash = useLocation({ select: (location) => location.hash })
  const scrolledTo = useRef<string | null>(null)
  const named = hash.startsWith(PREFIX)

  useEffect(() => {
    if (!ready || !named || scrolledTo.current === hash) return
    const element = document.getElementById(hash)
    if (!element) return
    scrolledTo.current = hash
    element.scrollIntoView({ block: "center" })
  }, [ready, named, hash])

  return named
}
