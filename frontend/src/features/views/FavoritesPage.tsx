import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { PencilIcon, StarIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import { useListCustomers } from "@/api/generated/customers/customers"
import type { FavoriteTaskRead, SavedViewRead } from "@/api/generated/model"
import { ViewPage } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { useListUsers } from "@/api/generated/users/users"
import {
  getListFavoriteTasksQueryKey,
  getListViewsQueryKey,
  useAddFavoriteTask,
  useCreateView,
  useListFavoriteTasks,
  useListViews,
  useRemoveFavoriteTask,
  useUpdateView,
} from "@/api/generated/views/views"
import { Hint } from "@/components/Hint"
import { Page } from "@/components/Page"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { ProjectDot } from "@/features/projects/color"
import { StatusIcon } from "@/features/tasks/status"

import { FavoriteNameDialog } from "./FavoriteNameDialog"
import { FavoritesEmpty } from "./FavoritesEmpty"
import { filterSummary, toSearch } from "./views"

/** All your favorites: starred tasks, then saved filters (Meine Arbeit's first, then per
 *  project). Open, rename or delete them. */
export function FavoritesPage() {
  const { t } = useTranslation()
  const views = useListViews()
  const tasks = useListFavoriteTasks()
  const users = useListUsers()
  const customers = useListCustomers()
  const projects = useListProjects()
  const [renaming, setRenaming] = useState<SavedViewRead | null>(null)
  const { rename, remove } = useFavoriteActions()

  // The API lists Meine Arbeit's first, then by project and name.
  const groups: {
    key: string
    title: React.ReactNode
    views: SavedViewRead[]
  }[] = []
  for (const view of views.data ?? []) {
    const key = view.project?.id ?? ViewPage.my_work
    let group = groups.find((g) => g.key === key)
    if (!group) {
      group = {
        key,
        title: view.project ? (
          <span className="flex items-center gap-2">
            <ProjectDot color={view.project.color} />
            {view.project.name}
          </span>
        ) : (
          t("nav.myWork")
        ),
        views: [],
      }
      groups.push(group)
    }
    group.views.push(view)
  }

  return (
    <Page>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">
          {t("views.title")}
        </h1>
        <p className="text-muted-foreground text-sm">{t("views.subtitle")}</p>
      </header>

      {views.isPending || tasks.isPending || users.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : views.isError || tasks.isError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("views.loadError")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              onClick={() => {
                void views.refetch()
                void tasks.refetch()
              }}
            >
              {t("actions.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : groups.length === 0 && tasks.data.length === 0 ? (
        <FavoritesEmpty />
      ) : (
        <>
          {tasks.data.length > 0 && <StarredTasks tasks={tasks.data} />}
          {groups.map((group) => (
            <section key={group.key} className="flex flex-col gap-1">
              <h2 className="text-muted-foreground text-sm font-medium">
                {group.title}
              </h2>
              <ul className="divide-y border-y">
                {group.views.map((view) => (
                  <li
                    key={view.id}
                    className="group flex items-center gap-3 py-1.5"
                  >
                    <FavoriteLink view={view}>
                      <span className="truncate font-medium">{view.name}</span>
                      <span className="text-muted-foreground truncate text-xs">
                        {filterSummary(t, view.filters, users.data ?? [], {
                          customers: customers.data,
                          projects: projects.data,
                        })}
                      </span>
                    </FavoriteLink>
                    <Hint label={t("views.rename", { name: view.name })}>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("views.rename", { name: view.name })}
                        onClick={() => setRenaming(view)}
                      >
                        <PencilIcon />
                      </Button>
                    </Hint>
                    <Hint label={t("views.delete", { name: view.name })}>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("views.delete", { name: view.name })}
                        onClick={() => void remove(view)}
                      >
                        <Trash2Icon />
                      </Button>
                    </Hint>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      <FavoriteNameDialog
        open={renaming !== null}
        onOpenChange={(open) => {
          if (!open) setRenaming(null)
        }}
        title={t("views.renameTitle")}
        initialName={renaming?.name}
        onSave={async (name) => {
          if (renaming) await rename(renaming, name)
        }}
      />
    </Page>
  )
}

/** Opens a favorite: its page with its filters. */
function FavoriteLink({
  view,
  children,
}: {
  view: SavedViewRead
  children: React.ReactNode
}) {
  const className =
    "hover:bg-muted/50 flex min-w-0 flex-1 items-baseline gap-3 rounded-md px-2 py-1 text-sm"
  const search = toSearch(view.filters)
  if (view.project) {
    return (
      <Link
        to="/projects/$projectKey"
        params={{ projectKey: view.project.key }}
        search={search}
        className={className}
      >
        {children}
      </Link>
    )
  }
  const { assignee: _assignee, view: _view, ...myWork } = search
  return (
    <Link to="/my-work" search={myWork} className={className}>
      {children}
    </Link>
  )
}

function useFavoriteActions() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const create = useCreateView()
  const update = useUpdateView()

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: getListViewsQueryKey() })
  }

  async function rename(view: SavedViewRead, name: string) {
    await update.mutateAsync({ viewId: view.id, data: { name } })
    await refresh()
  }

  // Deleting can be undone: the favorite is saved again as it was.
  async function restore(view: SavedViewRead) {
    try {
      await create.mutateAsync({
        data: {
          page: view.page,
          project_id: view.project?.id ?? null,
          name: view.name,
          filters: view.filters,
        },
      })
      await refresh()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  async function remove(view: SavedViewRead) {
    try {
      await update.mutateAsync({ viewId: view.id, data: { archived: true } })
      await refresh()
      toast.success(t("views.toast.deleted", { name: view.name }), {
        action: { label: t("actions.undo"), onClick: () => void restore(view) },
      })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return { rename, remove }
}

/** Your starred tasks and subtasks, each linking to its page, with a button to unstar. */
function StarredTasks({ tasks }: { tasks: FavoriteTaskRead[] }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const add = useAddFavoriteTask()
  const remove = useRemoveFavoriteTask()

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: getListFavoriteTasksQueryKey(),
    })
  }

  async function unstar(task: FavoriteTaskRead) {
    try {
      await remove.mutateAsync({ taskId: task.id })
      await refresh()
      toast.success(t("views.toast.unstarred", { title: task.title }), {
        action: {
          label: t("actions.undo"),
          onClick: () =>
            void add
              .mutateAsync({ taskId: task.id })
              .then(refresh)
              .catch((error: unknown) => toast.error(errorMessage(error))),
        },
      })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <section className="flex flex-col gap-1">
      <h2 className="text-muted-foreground text-sm font-medium">
        {t("views.tasks")}
      </h2>
      <ul className="divide-y border-y">
        {tasks.map((task) => (
          <li key={task.id} className="flex items-center gap-3 py-1.5">
            <Link
              to="/tasks/$taskKey"
              params={{ taskKey: task.key }}
              className="hover:bg-muted/50 flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-sm"
            >
              <StatusIcon status={task.status} />
              <span className="text-muted-foreground shrink-0 font-mono text-xs">
                {task.key}
              </span>
              <span className="truncate font-medium">{task.title}</span>
              <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 truncate text-xs">
                <ProjectDot color={task.project.color} />
                {task.parent_title
                  ? `${task.project.name} · ${task.parent_title}`
                  : task.project.name}
              </span>
            </Link>
            <Hint label={t("views.task.removeNamed", { title: task.title })}>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("views.task.removeNamed", { title: task.title })}
                onClick={() => void unstar(task)}
              >
                <StarIcon className="fill-current" />
              </Button>
            </Hint>
          </li>
        ))}
      </ul>
    </section>
  )
}
