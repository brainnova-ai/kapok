import { useQueryClient } from "@tanstack/react-query"
import { StarIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ViewPage } from "@/api/generated/model"
import {
  getListViewsQueryKey,
  useCreateView,
  useListViews,
} from "@/api/generated/views/views"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"

import { FavoriteNameDialog } from "./FavoriteNameDialog"
import { matchingView, toFilters, type ViewSearch } from "./views"

/** Saves this list's current filters as a favorite (a project's list, or Meine Arbeit).
 *  Filled while the filters are those of a saved favorite. Opening, renaming and deleting
 *  them happens on the Favoriten page. */
export function FavoriteFiltersButton({
  page,
  projectId,
  search,
}: {
  page: ViewPage
  projectId?: string
  search: ViewSearch
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const views = useListViews(
    page === ViewPage.project ? { page, project_id: projectId } : { page },
  )
  const create = useCreateView()
  const [saving, setSaving] = useState(false)
  const active = matchingView(views.data ?? [], search)

  async function save(name: string) {
    const saved = await create.mutateAsync({
      data: {
        page,
        project_id: page === ViewPage.project ? projectId : null,
        name,
        filters: toFilters(search),
      },
    })
    void queryClient.invalidateQueries({ queryKey: getListViewsQueryKey() })
    toast.success(t("views.toast.saved", { name: saved.name }))
  }

  return (
    <>
      <Hint
        label={
          active
            ? t("views.active", { name: active.name })
            : t("views.saveTitle")
        }
      >
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={t("views.saveTitle")}
          onClick={() => setSaving(true)}
        >
          <StarIcon className={active ? "fill-current" : undefined} />
        </Button>
      </Hint>
      <FavoriteNameDialog
        open={saving}
        onOpenChange={setSaving}
        title={t("views.saveTitle")}
        description={t("views.saveDescription")}
        onSave={save}
      />
    </>
  )
}
