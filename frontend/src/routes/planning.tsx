import { createFileRoute } from "@tanstack/react-router"

import { PlanningPage } from "@/features/planning/PlanningPage"
import { planningSearch } from "@/features/planning/planning"

export const Route = createFileRoute("/planning")({
  validateSearch: planningSearch,
  component: PlanningRoute,
})

function PlanningRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <PlanningPage
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  )
}
