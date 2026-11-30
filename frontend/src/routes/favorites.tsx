import { createFileRoute } from "@tanstack/react-router"

import { FavoritesPage } from "@/features/views/FavoritesPage"

export const Route = createFileRoute("/favorites")({
  component: FavoritesPage,
})
