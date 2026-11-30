import { useEffect } from "react"
import { useTranslation } from "react-i18next"

import { TaskStatus } from "@/api/generated/model"
import { statusLabel } from "@/features/tasks/status"
import { cn } from "@/lib/utils"

import { fauliAnimations, fauliMotion } from "./animations"
import { DONE_DROP_MS, hideDoneDrop, useDoneDrop } from "./done"
import { Sloth } from "./Sloth"

// Leaves falling across the content when "In Arbeit" just emptied: x in %, size in px.
// Written out so Tailwind sees every class.
const leafColors = [
  "bg-fauli-fur",
  "bg-fauli-stripe",
  "bg-fauli-accent",
  "bg-fauli-fur",
  "bg-fauli-blush",
] as const
const leaves = [6, 14, 22, 31, 39, 47, 55, 63, 71, 79, 86, 93].map((x, i) => ({
  x,
  size: 8 + (i % 3) * 3,
  color: leafColors[i % leafColors.length],
  duration: 4.2 + (i % 4) * 0.5,
  delay: (i * 0.37) % 1.6,
}))

/** Fauli dropping in on a vine at the top right of the content, with a speech bubble,
 *  after a task was marked Done (`showDoneDrop`). Decoration only: hidden from assistive
 *  technology and clicks pass through; the toast says the same. Mounted once in the
 *  layout, inside the (relative) content area below the header. */
export function DoneDrop() {
  const { t } = useTranslation()
  const drop = useDoneDrop()

  useEffect(() => {
    if (!drop) return
    const id = drop.id
    const timer = setTimeout(() => hideDoneDrop(id), DONE_DROP_MS)
    return () => clearTimeout(timer)
  }, [drop])

  if (!drop) return null
  return (
    <div
      // A new key restarts the animations for a second Done in a row.
      key={drop.id}
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-12 bottom-0 z-20 overflow-hidden"
    >
      <div
        className={cn(fauliMotion, "absolute top-0 right-24 h-85 w-27.5")}
        style={{ animation: fauliAnimations.drop }}
      >
        {/* The vine, with a few pixel leaves. */}
        <div className="bg-fauli-stripe absolute top-0 left-22 h-53.5 w-1.25" />
        <div className="bg-fauli-fur absolute top-15 left-23.5 size-2.5" />
        <div className="bg-fauli-fur absolute top-30 left-20 size-2.5" />
        <div className="bg-fauli-stripe absolute top-42.5 left-23.5 size-2.5" />
        <Sloth
          pose="vine"
          alt="vine2"
          baseAnimation={fauliAnimations.swap.base}
          altAnimation={fauliAnimations.swap.alt}
          scale={5}
          decorative
          className="absolute top-51 left-0"
        />
      </div>
      <div
        className={cn(
          fauliMotion,
          "bg-popover text-popover-foreground absolute top-59 right-55.5 max-w-65 rounded-xl border px-3.5 py-2.5 text-sm shadow-md",
        )}
        style={{ animation: fauliAnimations.bubble }}
      >
        {drop.groupEmptied
          ? t("mascot.done.bubbleGroupEmptied", {
              status: statusLabel(t, TaskStatus.in_progress),
            })
          : t("mascot.done.bubble")}
      </div>
      {drop.groupEmptied && (
        <div
          className={cn(fauliMotion, "absolute inset-0 motion-reduce:hidden")}
        >
          {leaves.map((leaf) => (
            <span
              key={leaf.x}
              className={cn("absolute top-0", leaf.color)}
              style={{
                left: `${leaf.x}%`,
                width: leaf.size,
                height: leaf.size,
                animation: fauliAnimations.leaf(leaf.duration, leaf.delay),
              }}
            />
          ))}
        </div>
      )}
    </div>
  )
}
