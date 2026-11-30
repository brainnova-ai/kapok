/** How far used time (logged) has come against planned time (budget or estimate):
 *  "near" from 80 %, "over" once it exceeds the plan. */
export type UsageLevel = "ok" | "near" | "over"

export function usageLevel(used: number, planned: number): UsageLevel {
  if (used > planned) return "over"
  return used >= planned * 0.8 ? "near" : "ok"
}

/** 0–100 for a progress bar; a plan of 0 counts as full. */
export function usagePercent(used: number, planned: number): number {
  return planned === 0 ? 100 : Math.min(100, (used / planned) * 100)
}
