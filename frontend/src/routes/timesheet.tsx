import { createFileRoute } from "@tanstack/react-router"
import { TimesheetPage } from "@/features/time/TimesheetPage"
import { timesheetSearch } from "@/features/time/timesheet"

export const Route = createFileRoute("/timesheet")({
  validateSearch: timesheetSearch,
  component: TimesheetRoute,
})

function TimesheetRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <TimesheetPage
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  )
}
