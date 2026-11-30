import { createFileRoute } from "@tanstack/react-router"

import { taskFilterSearch } from "@/features/tasks/filters"
import { MyWorkPage } from "@/features/tasks/MyWorkPage"

export const Route = createFileRoute("/my-work")({
  validateSearch: taskFilterSearch.omit({ assignee: true }),
  component: MyWorkRoute,
})

function MyWorkRoute() {
  const filters = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <MyWorkPage
      filters={filters}
      onFiltersChange={(next) => void navigate({ search: next, replace: true })}
    />
  )
}
