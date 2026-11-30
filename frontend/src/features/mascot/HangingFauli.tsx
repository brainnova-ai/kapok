import { cn } from "@/lib/utils"

import { fauliAnimations, fauliMotion } from "./animations"
import type { SlothPose } from "./poses"
import { Sloth } from "./Sloth"

/** Fauli hanging from a branch that runs across the container, with a few pixel leaves.
 *  Decoration only (hidden from assistive technology): the text next to it says it all. */
export function HangingFauli({
  pose = "hang",
  alt,
  altAnimation,
  scale,
  snoring = false,
  className,
}: {
  pose?: Extract<SlothPose, "hang" | "snooze">
  alt?: SlothPose
  altAnimation?: string
  scale: number
  /** Three z's rising next to him. */
  snoring?: boolean
  className?: string
}) {
  const s = Math.max(1, Math.round(scale))
  // The paws hold on in the sprite's second and third rows.
  const branchTop = s
  const leaf = { width: 2 * s, height: 2 * s }
  return (
    <div
      aria-hidden="true"
      className={cn("relative flex w-full justify-center", className)}
    >
      <div
        className="bg-fauli-outline absolute inset-x-0 rounded-r-lg"
        style={{ top: branchTop, height: 2 * s }}
      />
      <div
        className="bg-fauli-fur absolute left-[15%]"
        style={{ ...leaf, top: branchTop - 2 * s }}
      />
      <div
        className="bg-fauli-stripe absolute left-[15%]"
        style={{ ...leaf, top: branchTop - 4 * s, marginLeft: 2 * s }}
      />
      <div
        className="bg-fauli-stripe absolute right-[15%]"
        style={{ ...leaf, top: branchTop + 2 * s }}
      />
      <div
        className="bg-fauli-fur absolute right-[15%]"
        style={{ ...leaf, top: branchTop + 4 * s, marginRight: 2 * s }}
      />
      <div className="relative">
        <Sloth
          pose={pose}
          alt={alt}
          altAnimation={altAnimation}
          scale={s}
          decorative
        />
        {snoring && (
          <span
            className={cn(
              fauliMotion,
              "text-muted-foreground absolute left-full font-mono",
            )}
            style={{ top: "50%", marginLeft: s }}
          >
            {[0, 1.5, 3].map((delay, index) => (
              <span
                key={delay}
                className="absolute opacity-0"
                style={{
                  left: index * 8,
                  top: -index * 8,
                  fontSize: 14 + index * 4,
                  animation: fauliAnimations.z(delay),
                }}
              >
                {/* Not text: the "z" is a drawing of a snore. */}
                {index === 2 ? "Z" : "z"}
              </span>
            ))}
          </span>
        )}
      </div>
    </div>
  )
}
