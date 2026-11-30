import { createFileRoute, notFound } from "@tanstack/react-router"

import { ThemePreview } from "@/features/dev/ThemePreview"

// Development only: a page to review the theme on shadcn components.
export const Route = createFileRoute("/dev/theme")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound()
  },
  component: ThemePreview,
})
