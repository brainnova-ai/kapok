import { keepPreviousData, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChartColumnIcon,
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  getListCustomersQueryKey,
  useListCustomers,
  useUpdateCustomer,
} from "@/api/generated/customers/customers"
import type { CustomerRead } from "@/api/generated/model"
import { Page } from "@/components/Page"
import { SortableTableHead } from "@/components/SortableTableHead"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatEuro } from "@/lib/format"
import { useTableSort } from "@/lib/useTableSort"

import { CustomerFormDialog } from "./CustomerFormDialog"
import { CustomerLogo } from "./CustomerLogo"

type DialogState = { open: false } | { open: true; customer?: CustomerRead }

const SORT_KEYS = ["name", "rate", "status"] as const

function sortValue(
  customer: CustomerRead,
  key: (typeof SORT_KEYS)[number],
): string | number | null {
  switch (key) {
    case "name":
      return customer.name
    case "rate":
      return customer.default_hourly_rate_cents
    case "status":
      return customer.archived_at === null ? 0 : 1
  }
}

export function CustomersPage() {
  const { t } = useTranslation()
  const [showArchived, setShowArchived] = useState(false)
  const [dialog, setDialog] = useState<DialogState>({ open: false })
  // Keeps the current rows on screen while the archived switch loads, instead of a skeleton.
  const customers = useListCustomers(
    { include_archived: showArchived },
    { query: { placeholderData: keepPreviousData } },
  )
  const { sorting, sorted } = useTableSort(
    "kapok.customers-sort",
    SORT_KEYS,
    sortValue,
  )

  return (
    <Page>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {t("customers.title")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t("customers.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <Label className="flex items-center gap-2 font-normal">
            <Switch checked={showArchived} onCheckedChange={setShowArchived} />
            {t("customers.showArchived")}
          </Label>
          <Button variant="cta" onClick={() => setDialog({ open: true })}>
            <PlusIcon data-icon="inline-start" />
            {t("customers.new")}
          </Button>
        </div>
      </header>

      {customers.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : customers.isError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("customers.loadError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => void customers.refetch()}>
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : customers.data.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon />
            </EmptyMedia>
            <EmptyTitle>{t("customers.empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("customers.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="border-y">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableTableHead column="name" {...sorting}>
                  {t("customers.columns.name")}
                </SortableTableHead>
                <SortableTableHead
                  column="rate"
                  {...sorting}
                  className="text-right"
                >
                  {t("customers.columns.rate")}
                </SortableTableHead>
                <SortableTableHead column="status" {...sorting}>
                  {t("customers.columns.status")}
                </SortableTableHead>
                <TableHead className="w-12">
                  <span className="sr-only">
                    {t("customers.columns.actions")}
                  </span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted(customers.data).map((customer) => (
                <CustomerRow
                  key={customer.id}
                  customer={customer}
                  onEdit={() => setDialog({ open: true, customer })}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <CustomerFormDialog
        open={dialog.open}
        customer={dialog.open ? dialog.customer : undefined}
        onOpenChange={(open) => {
          if (!open) setDialog({ open: false })
        }}
      />
    </Page>
  )
}

function CustomerRow({
  customer,
  onEdit,
}: {
  customer: CustomerRead
  onEdit: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateCustomer()
  const navigate = useNavigate()
  const archived = customer.archived_at !== null

  async function setArchived(value: boolean) {
    try {
      const saved = await update.mutateAsync({
        customerId: customer.id,
        data: { archived: value },
      })
      void queryClient.invalidateQueries({
        queryKey: getListCustomersQueryKey(),
      })
      toast.success(
        t(value ? "customers.toast.archived" : "customers.toast.restored", {
          name: saved.name,
        }),
      )
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <TableRow className={archived ? "text-muted-foreground" : undefined}>
      <TableCell className="font-medium">
        <span className="flex items-center gap-2">
          <CustomerLogo customer={customer} />
          {customer.name}
        </span>
      </TableCell>
      <TableCell className="text-right font-mono">
        {customer.default_hourly_rate_cents === null ? (
          <span className="text-muted-foreground font-sans">
            {t("customers.noRate")}
          </span>
        ) : (
          t("customers.ratePerHour", {
            amount: formatEuro(customer.default_hourly_rate_cents),
          })
        )}
      </TableCell>
      <TableCell>
        <Badge variant={archived ? "outline" : "secondary"}>
          {archived
            ? t("customers.status.archived")
            : t("customers.status.active")}
        </Badge>
      </TableCell>
      <TableCell className="pr-4 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("customers.actions.menu", {
                  name: customer.name,
                })}
              />
            }
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <PencilIcon />
              {t("customers.actions.edit")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                // A shortcut: the report usually goes out for the month just finished.
                void navigate({
                  to: "/reports",
                  search: { customer: customer.id, range: "last_month" },
                })
              }
            >
              <ChartColumnIcon />
              {t("customers.actions.reportLastMonth")}
            </DropdownMenuItem>
            {archived ? (
              <DropdownMenuItem onClick={() => void setArchived(false)}>
                <ArchiveRestoreIcon />
                {t("customers.actions.restore")}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => void setArchived(true)}>
                <ArchiveIcon />
                {t("customers.actions.archive")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  )
}
