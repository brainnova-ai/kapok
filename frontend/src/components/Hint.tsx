import { type ReactElement, type ReactNode, useRef, useState } from "react"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/** Whether the element or something in it cuts its text short. */
function isCut(element: HTMLElement | null) {
  if (!element) return false
  return [element, ...element.querySelectorAll<HTMLElement>("*")].some(
    (part) => part.scrollWidth > part.clientWidth,
  )
}

/** A short text on hover and focus, in the app's tooltip style: use it instead of a
 *  native `title`, which every browser draws its own way. The element keeps its props;
 *  an icon-only button still needs its `aria-label` (the hint isn't in the page until
 *  it shows). Without a label it's just the element. */
export function Hint({
  label,
  children,
  side,
  whenCut = false,
}: {
  label: ReactNode
  /** The element to hint at; it takes the trigger's props and ref. */
  children: ReactElement
  side?: "top" | "bottom" | "left" | "right"
  /** Only when the element's text is cut short (the full text of a truncated title). */
  whenCut?: boolean
}) {
  // Typed as the trigger's default element; it's whatever `children` renders.
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  if (label === null || label === undefined || label === "") return children
  return (
    <Tooltip
      open={open}
      onOpenChange={(next) => setOpen(next && (!whenCut || isCut(ref.current)))}
    >
      <TooltipTrigger ref={ref} render={children} />
      <TooltipContent side={side} className="max-w-72 text-pretty">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
