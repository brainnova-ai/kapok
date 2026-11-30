import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { ProjectsPage } from "@/features/projects/ProjectsPage"

export const Route = createFileRoute("/projects/")({
  validateSearch: z.object({
    customer: z.string().optional(),
    // Shows the templates instead of the projects.
    templates: z.literal(true).optional().catch(undefined),
  }),
  component: ProjectsRoute,
})

function ProjectsRoute() {
  const { customer, templates } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <ProjectsPage
      customerId={customer}
      onCustomerChange={(customerId) =>
        void navigate({ search: { customer: customerId, templates } })
      }
      templates={templates === true}
      onTemplatesChange={(next) =>
        void navigate({ search: { customer, templates: next || undefined } })
      }
    />
  )
}
