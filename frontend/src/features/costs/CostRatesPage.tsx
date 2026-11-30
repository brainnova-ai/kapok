import { PencilIcon, UsersIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { useListCostRates } from "@/api/generated/costs/costs"
import type { CostRateRead, UserRead } from "@/api/generated/model"
import { useListUsers } from "@/api/generated/users/users"
import { Hint } from "@/components/Hint"
import { Page } from "@/components/Page"
import { SortableTableHead } from "@/components/SortableTableHead"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { UserAvatar } from "@/features/tasks/Assignees"
import { useIsAdmin } from "@/hooks/use-is-admin"
import { today } from "@/lib/dates"
import { formatDate, formatEuro } from "@/lib/format"
import { useTableSort } from "@/lib/useTableSort"

import { CostRateDialog } from "./CostRateDialog"
import { activeFirst, currentRate } from "./costRates"

/** The team with each person's internal hourly cost (admins only): the basis for the
 *  margins in the reports. People who have left are listed too, after the others: their
 *  hours still show in past reports. */
export function CostRatesPage() {
  const { t } = useTranslation()
  const { isAdmin, me } = useIsAdmin()
  const users = useListUsers(
    { include_inactive: true },
    { query: { enabled: isAdmin } },
  )
  const rates = useListCostRates({}, { query: { enabled: isAdmin } })
  const [editingId, setEditingId] = useState<string | null>(null)
  const editing = users.data?.find((user) => user.id === editingId)

  function content() {
    const loading = <Skeleton className="h-40 w-full" />
    const loadError = (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>{t("costRates.loadError")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="outline"
            onClick={() => {
              for (const query of [me, users, rates]) {
                if (query.isError) void query.refetch()
              }
            }}
          >
            {t("actions.retry")}
          </Button>
        </EmptyContent>
      </Empty>
    )

    // Until `me` has loaded, "not an admin" can't be told apart from "not known yet".
    // Errors only count without data: a failed background refetch keeps the last data.
    if (me.data === undefined) return me.isError ? loadError : loading
    if (!isAdmin) {
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon />
            </EmptyMedia>
            <EmptyTitle>{t("costRates.adminsOnly.title")}</EmptyTitle>
            <EmptyDescription>
              {t("costRates.adminsOnly.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )
    }
    if (users.data === undefined || rates.data === undefined) {
      return users.isError || rates.isError ? loadError : loading
    }
    return (
      <CostRatesTable
        users={users.data}
        rates={rates.data}
        onEdit={(user) => setEditingId(user.id)}
      />
    )
  }

  return (
    <Page>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">
          {t("costRates.title")}
        </h1>
        <p className="text-muted-foreground text-sm">
          {t("costRates.subtitle")}
        </p>
      </header>

      {content()}

      {/* Only with the rates loaded: a new version is matched against the existing ones. */}
      {editing && rates.data && (
        <CostRateDialog
          user={editing}
          rates={rates.data}
          onOpenChange={(open) => {
            if (!open) setEditingId(null)
          }}
        />
      )}
    </Page>
  )
}

const SORT_KEYS = ["person", "rate", "since"] as const

function CostRatesTable({
  users,
  rates,
  onEdit,
}: {
  users: UserRead[]
  rates: CostRateRead[]
  onEdit: (user: UserRead) => void
}) {
  const { t } = useTranslation()
  const { sorting, sorted } = useTableSort(
    "kapok.cost-rates-sort",
    SORT_KEYS,
    (user: UserRead, key) => {
      if (key === "person") return user.name
      const rate = currentRate(rates, user.id, today())
      if (!rate) return null
      return key === "rate" ? rate.hourly_cost_cents : rate.valid_from
    },
  )
  return (
    <div className="border-y">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableTableHead column="person" {...sorting} className="pl-4">
              {t("costRates.person")}
            </SortableTableHead>
            <SortableTableHead
              column="rate"
              {...sorting}
              className="w-40 text-right"
            >
              {t("costRates.costRate")}
            </SortableTableHead>
            <SortableTableHead column="since" {...sorting} className="w-36">
              {t("costRates.since")}
            </SortableTableHead>
            <TableHead className="w-12 pr-4" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted(activeFirst(users)).map((user) => {
            const rate = currentRate(rates, user.id, today())
            return (
              // People who have left: muted, like archived customers.
              <TableRow
                key={user.id}
                className={user.active ? undefined : "text-muted-foreground"}
              >
                <TableCell className="pl-4">
                  <span className="flex items-center gap-2">
                    <UserAvatar user={user} className="size-5" />
                    {user.name}
                    {!user.active && (
                      <Badge variant="outline">{t("costRates.left")}</Badge>
                    )}
                  </span>
                </TableCell>
                <TableCell className="text-right font-mono">
                  {rate ? (
                    t("costRates.perHour", {
                      amount: formatEuro(rate.hourly_cost_cents),
                    })
                  ) : (
                    <span className="text-muted-foreground font-sans">
                      {t("costRates.noRate")}
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {rate ? formatDate(rate.valid_from) : "–"}
                </TableCell>
                <TableCell className="pr-4 text-right">
                  <Hint label={t("costRates.edit", { name: user.name })}>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("costRates.edit", { name: user.name })}
                      onClick={() => onEdit(user)}
                    >
                      <PencilIcon />
                    </Button>
                  </Hint>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
