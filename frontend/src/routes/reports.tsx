import { createFileRoute } from "@tanstack/react-router"
import { ReportsPage } from "@/features/reports/ReportsPage"
import { reportSearch } from "@/features/reports/reportFilters"

export const Route = createFileRoute("/reports")({
  validateSearch: reportSearch,
  component: ReportsRoute,
})

function ReportsRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <ReportsPage
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  )
}
