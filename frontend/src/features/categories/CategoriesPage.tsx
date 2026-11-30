import { useQueryClient } from "@tanstack/react-query"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  PencilIcon,
  PlusIcon,
  TagIcon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import {
  getListCategoriesQueryKey,
  useListCategories,
  useUpdateCategory,
} from "@/api/generated/categories/categories"
import type { CategoryRead } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Page } from "@/components/Page"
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
import { useIsAdmin } from "@/hooks/use-is-admin"

import { CategoryFormDialog } from "./CategoryFormDialog"
import { activeFirst } from "./categoryForm"

/** The kinds of work a task can have (Sales, R&D …), apart from billable (admins). Only
 *  for the team's reports; customers never see them. Archived ones stay on their tasks. */
export function CategoriesPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const { isAdmin, me } = useIsAdmin()
  const categories = useListCategories({ include_archived: true })
  const update = useUpdateCategory()
  const [editing, setEditing] = useState<CategoryRead | "new" | null>(null)

  async function setArchived(category: CategoryRead, archived: boolean) {
    try {
      await update.mutateAsync({
        categoryId: category.id,
        data: { archived },
      })
      void queryClient.invalidateQueries({
        queryKey: getListCategoriesQueryKey(),
      })
      toast.success(
        t(
          archived ? "categories.toast.archived" : "categories.toast.restored",
          { name: category.name },
        ),
      )
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  function content() {
    const loading = <Skeleton className="h-40 w-full" />
    const loadError = (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>{t("categories.loadError")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="outline"
            onClick={() => {
              for (const query of [me, categories]) {
                if (query.isError) void query.refetch()
              }
            }}
          >
            {t("actions.retry")}
          </Button>
        </EmptyContent>
      </Empty>
    )

    if (me.data === undefined) return me.isError ? loadError : loading
    if (!isAdmin) {
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TagIcon />
            </EmptyMedia>
            <EmptyTitle>{t("categories.adminsOnly")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )
    }
    if (categories.data === undefined) {
      return categories.isError ? loadError : loading
    }
    if (categories.data.length === 0) {
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TagIcon />
            </EmptyMedia>
            <EmptyTitle>{t("categories.empty")}</EmptyTitle>
            <EmptyDescription>{t("categories.emptyHint")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )
    }
    return (
      <div className="border-y">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">{t("categories.name")}</TableHead>
              <TableHead className="w-24 pr-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {activeFirst(categories.data).map((category) => {
              const archived = category.archived_at !== null
              return (
                <TableRow
                  key={category.id}
                  className={archived ? "text-muted-foreground" : undefined}
                >
                  <TableCell className="pl-4">
                    <span className="flex items-center gap-2">
                      {category.name}
                      {archived && (
                        <Badge variant="outline">
                          {t("categories.archived")}
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="pr-4">
                    <span className="flex justify-end gap-1">
                      <Hint
                        label={t("categories.rename", { name: category.name })}
                      >
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("categories.rename", {
                            name: category.name,
                          })}
                          onClick={() => setEditing(category)}
                        >
                          <PencilIcon />
                        </Button>
                      </Hint>
                      <Hint
                        label={t(
                          archived
                            ? "categories.restore"
                            : "categories.archive",
                          { name: category.name },
                        )}
                      >
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={update.isPending}
                          aria-label={t(
                            archived
                              ? "categories.restore"
                              : "categories.archive",
                            { name: category.name },
                          )}
                          onClick={() => void setArchived(category, !archived)}
                        >
                          {archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                        </Button>
                      </Hint>
                    </span>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    )
  }

  return (
    <Page>
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {t("categories.title")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t("categories.subtitle")}
          </p>
        </div>
        {isAdmin && (
          <Button onClick={() => setEditing("new")}>
            <PlusIcon />
            {t("categories.add")}
          </Button>
        )}
      </header>

      {content()}

      <CategoryFormDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        category={editing === "new" ? undefined : (editing ?? undefined)}
      />
    </Page>
  )
}
