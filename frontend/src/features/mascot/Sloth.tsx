import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"

import { fauliAnimations, fauliMotion } from "./animations"
import {
  type PixelKey,
  pixelColors,
  pixelKeys,
  type SlothPose,
  slothPoses,
} from "./poses"

export type SlothPaths = Partial<Record<PixelKey, string>>

/** One SVG path per color: each horizontal run of a letter becomes a 1-unit-high rect. */
export function buildSlothPaths(rows: readonly string[]): SlothPaths {
  const out: SlothPaths = {}
  rows.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      const ch = row[x]
      let n = 1
      while (x + n < row.length && row[x + n] === ch) n++
      if (pixelKeys.includes(ch as PixelKey)) {
        const key = ch as PixelKey
        out[key] = `${out[key] ?? ""}M${x} ${y}h${n}v1h-${n}z`
      }
      x += n
    }
  })
  return out
}

const pathCache = new Map<SlothPose, SlothPaths>()

/** Memoized per pose: the maps never change. */
export function slothPaths(pose: SlothPose): SlothPaths {
  let paths = pathCache.get(pose)
  if (!paths) {
    paths = buildSlothPaths(slothPoses[pose])
    pathCache.set(pose, paths)
  }
  return paths
}

/** Size in px of a pose at a scale (whole pixels only). */
export function slothSize(pose: SlothPose, scale: number) {
  const rows = slothPoses[pose]
  const s = Math.max(1, Math.round(scale))
  return { width: rows[0].length * s, height: rows.length * s }
}

function Frame({
  pose,
  style,
}: {
  pose: SlothPose
  style?: React.CSSProperties
}) {
  const rows = slothPoses[pose]
  const paths = slothPaths(pose)
  return (
    <svg
      viewBox={`0 0 ${rows[0].length} ${rows.length}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      className="absolute inset-0 block size-full"
      style={style}
    >
      {pixelKeys.map((key) =>
        paths[key] ? (
          <path key={key} d={paths[key]} className={pixelColors[key]} />
        ) : null,
      )}
    </svg>
  )
}

export interface SlothProps {
  pose: SlothPose
  /** Screen px per sprite pixel; rounded to whole pixels. */
  scale: number
  /** Second frame, stacked on top with opacity 0 and shown by `altAnimation`. */
  alt?: SlothPose
  /** Animation of the second frame; defaults to `fauliAnimations.blink4s` when `alt` is set. */
  altAnimation?: string
  /** Animation of the base frame (e.g. `fauliAnimations.swap.base`). */
  baseAnimation?: string
  /** Mirrors Fauli horizontally. */
  flip?: boolean
  /** Accessible name; defaults to "Fauli, das Faultier". */
  label?: string
  /** Hidden from assistive technology (when the text next to it says it all). */
  decorative?: boolean
  className?: string
}

/** Fauli, the pixel-art sloth, as a crisp SVG sprite. */
export function Sloth({
  pose,
  scale,
  alt,
  altAnimation = fauliAnimations.blink4s,
  baseAnimation,
  flip = false,
  label,
  decorative = false,
  className,
}: SlothProps) {
  const { t } = useTranslation()
  const { width, height } = slothSize(pose, scale)
  return (
    <span
      data-slot="sloth"
      className={cn(fauliMotion, "relative inline-block shrink-0", className)}
      style={{
        width,
        height,
        transform: flip ? "scaleX(-1)" : undefined,
      }}
      {...(decorative
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": label ?? t("mascot.alt") })}
    >
      <Frame pose={pose} style={{ animation: baseAnimation }} />
      {alt && (
        <Frame pose={alt} style={{ opacity: 0, animation: altAnimation }} />
      )}
    </span>
  )
}
