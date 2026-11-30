import { cn } from "cn"
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react"
import type * as React from "react"
import { useTranslation } from "react-i18next"
import { Hint } from "@/components/Hint"

import { Button } from "@/components/ui/button"
import { TableHead } from "@/components/ui/table"
import { nextSort, type Sort } from "@/lib/sorting"

/** A table's column heading that sorts by it: click for up, again for down, a third time
 *  for the table's own order. The arrow shows how it's sorted. */
export function SortableTableHead<K extends string>({
  column,
  sort,
  onSortChange,
  className,
  children,
}: {
  column: K
  sort: Sort<K> | null
  onSortChange: (sort: Sort<K> | null) => void
  className?: string
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const direction = sort?.key === column ? sort.direction : null
  const Icon =
    direction === "asc"
      ? ArrowUpIcon
      : direction === "desc"
        ? ArrowDownIcon
        : ArrowUpDownIcon
  return (
    <TableHead
      className={className}
      aria-sort={
        direction === "asc"
          ? "ascending"
          : direction === "desc"
            ? "descending"
            : undefined
      }
    >
      <Hint label={t("table.sort")}>
        <Button
          variant="ghost"
          size="xs"
          className="-ml-2 font-medium"
          onClick={() => onSortChange(nextSort(sort, column))}
        >
          {children}
          <Icon
            data-icon="inline-end"
            className={cn(!direction && "text-muted-foreground/60")}
          />
        </Button>
      </Hint>
    </TableHead>
  )
}
