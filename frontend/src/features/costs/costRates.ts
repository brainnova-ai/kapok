import type { CostRateRead, UserRead } from "@/api/generated/model"

/** Someone's versions, newest first. */
export function ratesOf(rates: CostRateRead[], userId: string): CostRateRead[] {
  return rates
    .filter((rate) => rate.user.id === userId)
    .sort((a, b) => b.valid_from.localeCompare(a.valid_from))
}

/** Someone's version in force on `day` (an API day). */
export function currentRate(
  rates: CostRateRead[],
  userId: string,
  day: string,
): CostRateRead | undefined {
  return ratesOf(rates, userId).find((rate) => rate.valid_from <= day)
}

/** The team for the rates table: active people first, then those who have left, each
 *  group in the order given. */
export function activeFirst(users: UserRead[]): UserRead[] {
  return users.toSorted((a, b) => Number(!a.active) - Number(!b.active))
}
