import { parseSort, type Sort, sortBy } from "@/lib/sorting"
import { useStoredState } from "@/lib/storedState"

/** What each `SortableTableHead` of a table gets. */
export interface Sorting<K extends string> {
  sort: Sort<K> | null
  onSortChange: (sort: Sort<K> | null) => void
}

/** A table sorted by a click on its column headings, remembered per browser under
 *  `storageKey`. Spread `sorting` onto each `SortableTableHead`; `sorted` puts rows in
 *  that order (the table's own order until a column is picked). */
export function useTableSort<T, K extends string>(
  storageKey: string,
  keys: readonly K[],
  value: (item: T, key: K) => string | number | null,
) {
  const [sort, setSort] = useStoredState<Sort<K> | null>(
    storageKey,
    null,
    parseSort(keys),
  )
  const sorting: Sorting<K> = { sort, onSortChange: setSort }
  return {
    sorting,
    sorted: (items: readonly T[]) => sortBy(items, sort, value),
  }
}
