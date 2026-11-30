import { createContext, useContext } from "react"

import type { CellRef } from "./conflicts"

/** What the matrix's cells need from the page besides the plan: the conflict behind a
 *  red cell. */
export interface PlanInteraction {
  /** The key of the conflict behind a red cell, if there is one. */
  conflictAt?: (cell: CellRef) => string | undefined
  /** Opens the conflicts tab at that conflict. */
  openConflict?: (key: string) => void
}

export const PlanInteractionContext = createContext<PlanInteraction>({})

export function usePlanInteraction(): PlanInteraction {
  return useContext(PlanInteractionContext)
}
