import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { TeamPage } from "@/features/team/TeamPage"
import { today } from "@/lib/dates"

export const Route = createFileRoute("/team")({
  validateSearch: z.object({
    // Any day of the month or week shown; empty means today.
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .catch(undefined),
    // The month at a glance, unless a week in detail.
    view: z.literal("week").optional().catch(undefined),
  }),
  component: TeamRoute,
})

function TeamRoute() {
  const { day, view } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <TeamPage
      day={day ?? today()}
      view={view ?? "month"}
      onChange={(next) =>
        void navigate({
          search: {
            day: next.day,
            view: next.view === "week" ? "week" : undefined,
          },
          replace: true,
        })
      }
    />
  )
}
