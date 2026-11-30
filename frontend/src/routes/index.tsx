import { createFileRoute, redirect } from "@tanstack/react-router"

// My work is the start page; there is no separate home page.
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/my-work", replace: true })
  },
})
