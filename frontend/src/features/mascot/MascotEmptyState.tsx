import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import type { SlothPose } from "./poses"
import { useMascot } from "./preference"
import { Sloth } from "./Sloth"

export interface MascotEmptyStateProps {
  title: React.ReactNode
  description?: React.ReactNode
  /** Buttons or links below the text. */
  children?: React.ReactNode
  pose?: SlothPose
  /** Second frame; blinks by default (sit + blink). */
  alt?: SlothPose
  altAnimation?: string
  scale?: number
  className?: string
}

/** An empty state with Fauli above the text. Without the sloth when the user turned
 * ambient appearances off (Fauli: "Nur Erfolge" or "Aus"). */
export function MascotEmptyState({
  title,
  description,
  children,
  pose = "sit",
  alt = pose === "sit" ? "blink" : undefined,
  altAnimation,
  scale = 4,
  className,
}: MascotEmptyStateProps) {
  const { showAmbient } = useMascot()
  return (
    <Empty className={className}>
      <EmptyHeader>
        {showAmbient && (
          <EmptyMedia>
            <Sloth
              pose={pose}
              alt={alt}
              altAnimation={altAnimation}
              scale={scale}
              decorative
            />
          </EmptyMedia>
        )}
        <EmptyTitle>{title}</EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Empty>
  )
}
