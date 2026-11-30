import type { WorkScheduleRead } from "@/api/generated/model"

/** The version in force on `day` (an API day): the latest one valid from then or earlier. */
export function scheduleOn(
  versions: WorkScheduleRead[],
  day: string,
): WorkScheduleRead | undefined {
  return [...versions]
    .filter((version) => version.valid_from <= day)
    .sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0]
}
