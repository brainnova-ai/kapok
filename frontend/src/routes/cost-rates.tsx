import { createFileRoute } from "@tanstack/react-router"

import { CostRatesPage } from "@/features/costs/CostRatesPage"

export const Route = createFileRoute("/cost-rates")({
  component: CostRatesPage,
})
