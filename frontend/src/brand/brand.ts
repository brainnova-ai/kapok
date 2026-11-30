import meta from "./brand.json"
import type { Brand } from "./types"

/** kapok's own look: Fauli and the name, no organization's wordmark. */
export const brand: Brand = { ...meta, wordmark: null }
