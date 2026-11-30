/** A table sorted by one column, up or down; null: the table's own order. */
export interface Sort<K extends string> {
  key: K
  direction: "asc" | "desc"
}

/** The sort after clicking a column's heading: up, then down, then the table's own order
 *  again. */
export function nextSort<K extends string>(
  current: Sort<K> | null,
  key: K,
): Sort<K> | null {
  if (current?.key !== key) return { key, direction: "asc" }
  return current.direction === "asc" ? { key, direction: "desc" } : null
}

/** Reads a stored sort back, if it's one of `keys`. */
export function parseSort<K extends string>(
  keys: readonly K[],
): (stored: unknown) => Sort<K> | null | undefined {
  return (stored) => {
    if (stored === null) return null
    if (typeof stored !== "object") return undefined
    const { key, direction } = stored as Record<string, unknown>
    if (!keys.includes(key as K)) return undefined
    if (direction !== "asc" && direction !== "desc") return undefined
    return { key: key as K, direction }
  }
}

const collator = new Intl.Collator("de-DE", {
  numeric: true,
  sensitivity: "base",
})

/** Compares texts as people read them (German, "Projekt 2" before "Projekt 10"). */
export function compareText(a: string, b: string): number {
  return collator.compare(a, b)
}

/** Sorts by `value` per column; empty values (null) go last either way. */
export function sortBy<T, K extends string>(
  items: readonly T[],
  sort: Sort<K> | null,
  value: (item: T, key: K) => string | number | null,
): T[] {
  if (!sort) return [...items]
  const sign = sort.direction === "asc" ? 1 : -1
  return [...items].sort((a, b) => {
    const x = value(a, sort.key)
    const y = value(b, sort.key)
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    const order =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : compareText(String(x), String(y))
    return sign * order
  })
}
