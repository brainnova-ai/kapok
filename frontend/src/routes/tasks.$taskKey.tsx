import { createFileRoute } from "@tanstack/react-router"

import { TaskPage } from "@/features/tasks/TaskPage"

export const Route = createFileRoute("/tasks/$taskKey")({
  component: TaskRoute,
})

function TaskRoute() {
  const { taskKey } = Route.useParams()
  // Keyed so drafts (title, description) reset when moving to another task.
  return <TaskPage key={taskKey} taskKey={taskKey} />
}
