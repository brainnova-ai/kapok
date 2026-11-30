import { cn } from "cn"

import { ProjectColor } from "@/api/generated/model"

export const projectColors = Object.values(ProjectColor)

// Written out so Tailwind sees every class. For dots, and parts of bars that aren't a
// Progress (e.g. the planning page's stacked bars).
export const projectBgClass: Record<ProjectColor, string> = {
  teal: "bg-project-teal",
  orange: "bg-project-orange",
  mint: "bg-project-mint",
  blue: "bg-project-blue",
  berry: "bg-project-berry",
  violet: "bg-project-violet",
}

/** For bars (e.g. budget), on the indicator inside shadcn's Progress. */
export const progressColorClass: Record<ProjectColor, string> = {
  teal: "[&_[data-slot=progress-indicator]]:bg-project-teal",
  orange: "[&_[data-slot=progress-indicator]]:bg-project-orange",
  mint: "[&_[data-slot=progress-indicator]]:bg-project-mint",
  blue: "[&_[data-slot=progress-indicator]]:bg-project-blue",
  berry: "[&_[data-slot=progress-indicator]]:bg-project-berry",
  violet: "[&_[data-slot=progress-indicator]]:bg-project-violet",
}

/** The project's color next to its name. Decorative: the name always carries the identity. */
export function ProjectDot({
  color,
  className,
}: {
  color: ProjectColor
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        projectBgClass[color],
        className,
      )}
    />
  )
}
