import type { ReactNode } from "react"

import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"

import { fauliAnimations, fauliMotion } from "./animations"
import { LOADER_DELAY_MS, useDelayed } from "./moments"
import { useMascot } from "./preference"
import { Sloth } from "./Sloth"

/** Fauli climbing along a progress track, with what is loading underneath. */
export function MascotLoader({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-10">
      <div className="relative h-28 w-64">
        <Progress
          value={null}
          aria-label={label}
          className="absolute inset-x-0 top-0"
        />
        <div
          className={cn(fauliMotion, "absolute -top-1 left-0")}
          style={{ animation: fauliAnimations.crawl }}
        >
          <Sloth
            pose="climb"
            alt="hang"
            altAnimation="none"
            scale={4}
            decorative
          />
        </div>
      </div>
      <span className="text-muted-foreground font-mono text-sm">{label}</span>
    </div>
  )
}

/** Render while something loads: the skeleton first, and the climbing Fauli once it
 *  takes longer than LOADER_DELAY_MS (only when Fauli may show everywhere). */
export function DelayedMascotLoader({
  label,
  children,
}: {
  label: string
  /** The skeleton shown for fast loads (and always without Fauli). */
  children: ReactNode
}) {
  const { showAmbient } = useMascot()
  const slow = useDelayed(LOADER_DELAY_MS)
  return showAmbient && slow ? <MascotLoader label={label} /> : children
}
