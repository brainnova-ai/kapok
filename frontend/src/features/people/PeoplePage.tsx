import { useQueryClient } from "@tanstack/react-query"
import {
  PencilIcon,
  PlusIcon,
  UserCheckIcon,
  UsersIcon,
  UserXIcon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { UserRead } from "@/api/generated/model"
import {
  getListUsersQueryKey,
  useListUsers,
  useUpdateUser,
} from "@/api/generated/users/users"
import { Hint } from "@/components/Hint"
import { Page } from "@/components/Page"
import { SortableTableHead } from "@/components/SortableTableHead"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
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
import { useTableSort } from "@/lib/useTableSort"

import { PersonFormDialog } from "./PersonFormDialog"
import { activeFirst } from "./personForm"

/** Who may sign in, and as what (admins only). Nobody is deleted: someone who leaves is
 *  deactivated, so their hours, tasks and comments stay. */
export function PeoplePage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const { isAdmin, me } = useIsAdmin()
  const users = useListUsers(
    { include_inactive: true },
    { query: { enabled: isAdmin } },
  )
  const update = useUpdateUser()
  const [editing, setEditing] = useState<UserRead | "new" | null>(null)
  const [deactivating, setDeactivating] = useState<UserRead | null>(null)

  async function setActive(person: UserRead, active: boolean) {
    try {
      await update.mutateAsync({ userId: person.id, data: { active } })
      void queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() })
      toast.success(
        t(active ? "people.toast.reactivated" : "people.toast.deactivated", {
          name: person.name,
        }),
      )
      setDeactivating(null)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  function content() {
    const loading = <Skeleton className="h-40 w-full" />
    const loadError = (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>{t("people.loadError")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="outline"
            onClick={() => {
              for (const query of [me, users]) {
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
            <EmptyTitle>{t("people.adminsOnly.title")}</EmptyTitle>
            <EmptyDescription>
              {t("people.adminsOnly.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )
    }
    if (users.data === undefined) return users.isError ? loadError : loading
    return (
      <PeopleTable
        people={users.data}
        meId={me.data.id}
        busy={update.isPending}
        onEdit={setEditing}
        onDeactivate={setDeactivating}
        onReactivate={(person) => void setActive(person, true)}
      />
    )
  }

  const editingPerson = editing === "new" ? undefined : (editing ?? undefined)
  return (
    <Page>
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {t("people.title")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t("people.subtitle")}
          </p>
        </div>
        {isAdmin && (
          <Button onClick={() => setEditing("new")}>
            <PlusIcon />
            {t("people.add")}
          </Button>
        )}
      </header>

      {content()}

      <PersonFormDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        person={editingPerson}
        isSelf={editingPerson !== undefined && editingPerson.id === me.data?.id}
      />

      <AlertDialog
        open={deactivating !== null}
        onOpenChange={(open) => {
          // Stays open while the request runs.
          if (!open && !update.isPending) setDeactivating(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("people.deactivateConfirm.title", {
                name: deactivating?.name ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("people.deactivateConfirm.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={update.isPending}>
              {t("actions.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={update.isPending}
              onClick={() => {
                if (deactivating) void setActive(deactivating, false)
              }}
            >
              {t("people.deactivate")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}

const SORT_KEYS = ["name", "email", "role"] as const

function sortValue(
  person: UserRead,
  key: (typeof SORT_KEYS)[number],
): string | number {
  switch (key) {
    case "name":
      return person.name
    case "email":
      return person.email
    case "role":
      return person.role === "admin" ? 0 : 1
  }
}

function PeopleTable({
  people,
  meId,
  busy,
  onEdit,
  onDeactivate,
  onReactivate,
}: {
  people: UserRead[]
  meId: string
  busy: boolean
  onEdit: (person: UserRead) => void
  onDeactivate: (person: UserRead) => void
  onReactivate: (person: UserRead) => void
}) {
  const { t } = useTranslation()
  const { sorting, sorted } = useTableSort(
    "kapok.people-sort",
    SORT_KEYS,
    sortValue,
  )
  return (
    <div className="border-y">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableTableHead column="name" {...sorting} className="pl-4">
              {t("people.person")}
            </SortableTableHead>
            <SortableTableHead column="email" {...sorting}>
              {t("people.email")}
            </SortableTableHead>
            <SortableTableHead column="role" {...sorting} className="w-32">
              {t("people.roleColumn")}
            </SortableTableHead>
            <TableHead className="w-20 pr-4" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted(activeFirst(people)).map((person) => {
            const isSelf = person.id === meId
            return (
              // People who have left: muted, like archived customers.
              <TableRow
                key={person.id}
                className={person.active ? undefined : "text-muted-foreground"}
              >
                <TableCell className="pl-4">
                  <span className="flex items-center gap-2">
                    <UserAvatar user={person} className="size-5" />
                    {person.name}
                    {isSelf && (
                      <span className="text-muted-foreground">
                        {t("people.you")}
                      </span>
                    )}
                    {!person.active && (
                      <Badge variant="outline">{t("people.inactive")}</Badge>
                    )}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {person.email}
                </TableCell>
                <TableCell>
                  {person.role === "admin" ? (
                    <Badge variant="secondary">{t("people.role.admin")}</Badge>
                  ) : (
                    t("people.role.member")
                  )}
                </TableCell>
                <TableCell className="pr-4 text-right whitespace-nowrap">
                  <Hint label={t("people.edit", { name: person.name })}>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("people.edit", { name: person.name })}
                      onClick={() => onEdit(person)}
                    >
                      <PencilIcon />
                    </Button>
                  </Hint>
                  {/* Nobody takes away their own access. */}
                  {!isSelf &&
                    (person.active ? (
                      <Hint
                        label={t("people.deactivateNamed", {
                          name: person.name,
                        })}
                      >
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("people.deactivateNamed", {
                            name: person.name,
                          })}
                          onClick={() => onDeactivate(person)}
                        >
                          <UserXIcon />
                        </Button>
                      </Hint>
                    ) : (
                      <Hint
                        label={t("people.reactivateNamed", {
                          name: person.name,
                        })}
                      >
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("people.reactivateNamed", {
                            name: person.name,
                          })}
                          disabled={busy}
                          onClick={() => onReactivate(person)}
                        >
                          <UserCheckIcon />
                        </Button>
                      </Hint>
                    ))}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
