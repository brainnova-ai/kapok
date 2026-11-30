import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { ProjectPage } from "@/features/projects/ProjectPage"
import { taskFilterSearch } from "@/features/tasks/filters"

export const Route = createFileRoute("/projects/$projectKey")({
  // The project is the page's; customer and "new for me" are Meine Arbeit's.
  validateSearch: taskFilterSearch
    .omit({ customer: true, project: true, recent: true })
    .extend({
      view: z
        .enum(["list", "board", "chat", "gantt", "notes", "files"])
        .optional()
        .catch(undefined),
      // The Gantt chart's scale; week when unset (not written to the URL).
      zoom: z.enum(["week", "month"]).optional().catch(undefined),
    }),
  component: ProjectRoute,
})

function ProjectRoute() {
  const { projectKey } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <ProjectPage
      projectKey={projectKey}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  )
}
