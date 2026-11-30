import { cn } from "cn"
import { type ReactNode, useRef, useState } from "react"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/** Text that ends in "…" where it doesn't fit (in a table cell, say), and shows itself
 *  whole in a tooltip on hover, but only when it was cut off. Its parent needs room to
 *  shrink (`min-w-0` in a flex row, a fixed or max width otherwise). `children` show
 *  the text styled (a muted part, say); the tooltip shows `text`. */
export function TruncatedText({
  text,
  className,
  children,
}: {
  text: string
  className?: string
  children?: ReactNode
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <Tooltip
      open={open}
      onOpenChange={(next) => {
        const element = ref.current
        // Only when cut off: a name that fits needs no tooltip.
        setOpen(
          next && element !== null && element.scrollWidth > element.clientWidth,
        )
      }}
    >
      <TooltipTrigger
        render={
          <span ref={ref} className={cn("block min-w-0 truncate", className)} />
        }
      >
        {children ?? text}
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}
