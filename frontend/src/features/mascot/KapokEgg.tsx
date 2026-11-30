import { type ReactNode, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { fauliAnimations, fauliMotion } from "./animations"
import { useMascot } from "./preference"
import { Sloth } from "./Sloth"

/** How long the pointer rests on the name before Fauli peeks. */
export const PEEK_AFTER_MS = 3000
// One run of fauliAnimations.peek (up, stays, back down).
const PEEK_MS = 7000
const peekOnce = fauliAnimations.peek.replace("infinite", "1 both")

/** Easter egg: resting the pointer on `children` (the "kapok" name) for 3 s makes Fauli
 *  peek up from behind it, once per hover. Decoration only, when Fauli shows everywhere.
 *  `children` needs an opaque background so Fauli comes out from behind the letters. */
export function KapokEgg({ children }: { children: ReactNode }) {
  const { showAmbient } = useMascot()
  const [peeking, setPeeking] = useState(false)
  const hover = useRef<number | undefined>(undefined)
  const done = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      window.clearTimeout(hover.current)
      window.clearTimeout(done.current)
    },
    [],
  )

  return (
    <span
      className="relative inline-flex"
      onPointerEnter={() => {
        if (!showAmbient || peeking) return
        hover.current = window.setTimeout(() => {
          setPeeking(true)
          done.current = window.setTimeout(() => setPeeking(false), PEEK_MS)
        }, PEEK_AFTER_MS)
      }}
      onPointerLeave={() => window.clearTimeout(hover.current)}
    >
      {peeking && (
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-[calc(100%-4px)] left-1/2 h-[22px] w-10 -translate-x-1/2 overflow-hidden"
        >
          <span
            className={cn(fauliMotion, "flex")}
            style={{ animation: peekOnce }}
          >
            <Sloth
              pose="peek"
              alt="peekblink"
              altAnimation={fauliAnimations.blink3s}
              scale={2}
              decorative
            />
          </span>
        </span>
      )}
      <span className="relative">{children}</span>
    </span>
  )
}

/** Command palette easter egg: whether the search asks for Fauli. */
export function isFauliQuery(typed: string): boolean {
  return typed.trim().toLowerCase() === "fauli"
}

/** Fauli waves back (a short toast). */
export function useFauliWave() {
  const { t } = useTranslation()
  return () =>
    toast(t("mascot.egg.waveToast"), {
      id: "mascot-wave",
      duration: 4000,
      icon: (
        <Sloth
          pose="wave"
          alt="wave2"
          baseAnimation={fauliAnimations.swap.base}
          altAnimation={fauliAnimations.swap.alt}
          scale={2}
          decorative
        />
      ),
      // Sonner sizes the icon slot for 16px icons.
      classNames: { icon: "size-auto! mx-0! mr-1!" },
    })
}
