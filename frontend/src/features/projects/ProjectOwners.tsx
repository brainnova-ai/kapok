import { useQueryClient } from "@tanstack/react-query"
import { UserRoundPlusIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { ProjectRead } from "@/api/generated/model"
import {
  getGetProjectByKeyQueryKey,
  getListProjectsQueryKey,
  useUpdateProject,
} from "@/api/generated/projects/projects"
import { AssigneeAvatars, AssigneeMenu } from "@/features/tasks/Assignees"

/** Who is responsible for the project: avatars in the header (names in their tooltips)
 *  that open the people menu. */
export function ProjectOwners({ project }: { project: ProjectRead }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateProject()

  async function save(ownerIds: string[]) {
    try {
      const saved = await update.mutateAsync({
        projectId: project.id,
        data: { owner_ids: ownerIds },
      })
      // The page shows the saved project right away: the menu lets go of its selection
      // once this resolves, and in between the old owners would flash back.
      queryClient.setQueryData(getGetProjectByKeyQueryKey(project.key), saved)
      void queryClient.invalidateQueries({
        queryKey: getListProjectsQueryKey(),
      })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <AssigneeMenu
      users={project.owners}
      onChange={save}
      label={t("projects.owners.change")}
    >
      {(owners) =>
        owners.length === 0 ? (
          // With nobody set, a word says what the icon is for.
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <UserRoundPlusIcon aria-hidden />
            {t("projects.owners.set")}
          </span>
        ) : (
          <AssigneeAvatars users={owners} />
        )
      }
    </AssigneeMenu>
  )
}
