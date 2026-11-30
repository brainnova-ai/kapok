import type { ComponentProps } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** A click target inside a calendar cell or chip: shadcn's Button (focus ring, disabled
 *  state), sized and colored by the caller. Its own hover background is off, so absence
 *  tints stay; it darkens a little instead. Text keeps the cell's size, starts left and
 *  wraps, like the read-only chips next to it. */
export function CellButton({
  className,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      className={cn(
        "h-auto min-h-0 justify-start gap-1 rounded-sm border-0 p-0 text-[length:inherit] font-normal whitespace-normal hover:bg-transparent hover:brightness-95 aria-expanded:bg-transparent dark:hover:bg-transparent",
        className,
      )}
      {...props}
    />
  )
}
