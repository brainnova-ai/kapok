import { Link } from "@tanstack/react-router"
import { PlusIcon, XIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import type { TaskDetailRead, TaskLink } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import { OPEN_STATUSES, TaskPicker } from "@/features/time/TaskPicker"
import { cn } from "@/lib/utils"

import { notPickable } from "./blockers"
import { isOpen, StatusIcon, statusLabel } from "./status"
import { useTaskMutations } from "./useTaskMutations"

/** "Blocked by" (editable: open tasks of the same project this one waits on) and
 *  "Blocks" (the open tasks waiting on this one; shown when there are any). */
export function Dependencies({ task }: { task: TaskDetailRead }) {
  const { t } = useTranslation()
  const { updateTask } = useTaskMutations()
  const [adding, setAdding] = useState(false)
  // Each click sends only its own change, and the buttons wait for it: quick clicks
  // can't bring back a blocker that was just removed.
  const [saving, setSaving] = useState(false)
  // Finished tasks are hidden on both sides: a done blocker no longer holds anything up,
  // and a done task no longer waits. The links stay (and show again if a task reopens).
  const blockedBy = task.blocked_by.filter((blocker) => isOpen(blocker.status))
  const blocks = task.blocks.filter((blocked) => isOpen(blocked.status))
  async function change(
    blockers: { add_blocker_ids: string[] } | { remove_blocker_ids: string[] },
  ) {
    setSaving(true)
    try {
      await updateTask(task.id, blockers)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">
        {t("tasks.dependencies.heading")}
      </h2>
      <div className="flex flex-col gap-1">
        <h3 className="text-muted-foreground text-xs font-medium">
          {t("tasks.dependencies.blockedBy")}
        </h3>
        <div className="border-y">
          {blockedBy.length > 0 && (
            <ul className="divide-y">
              {blockedBy.map((blocker) => (
                <LinkRow
                  key={blocker.id}
                  task={blocker}
                  disabled={saving}
                  onRemove={() =>
                    void change({ remove_blocker_ids: [blocker.id] })
                  }
                />
              ))}
            </ul>
          )}
          <div
            className={cn(
              "flex items-center gap-2 px-3 py-1.5",
              blockedBy.length > 0 && "border-t",
            )}
          >
            {adding ? (
              <>
                <TaskPicker
                  value={null}
                  params={{
                    status: OPEN_STATUSES,
                    project_id: task.project.id,
                  }}
                  exclude={notPickable(task)}
                  placeholder={t("tasks.dependencies.pickPlaceholder")}
                  className="h-8 flex-1"
                  onChange={(picked) => {
                    if (picked) void change({ add_blocker_ids: [picked.id] })
                    setAdding(false)
                  }}
                />
                <Hint label={t("actions.cancel")}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("actions.cancel")}
                    onClick={() => setAdding(false)}
                  >
                    <XIcon />
                  </Button>
                </Hint>
              </>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                disabled={saving}
                onClick={() => setAdding(true)}
              >
                <PlusIcon data-icon="inline-start" />
                {t("tasks.dependencies.add")}
              </Button>
            )}
          </div>
        </div>
      </div>
      {blocks.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-muted-foreground text-xs font-medium">
            {t("tasks.dependencies.blocks")}
          </h3>
          <ul className="divide-y border-y">
            {blocks.map((blocked) => (
              <LinkRow key={blocked.id} task={blocked} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function LinkRow({
  task,
  onRemove,
  disabled,
}: {
  task: TaskLink
  onRemove?: () => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <li className="flex items-center gap-3 px-3 py-1.5">
      <Hint label={statusLabel(t, task.status)}>
        <span className="inline-flex">
          <StatusIcon status={task.status} />
        </span>
      </Hint>
      <span className="text-muted-foreground w-20 shrink-0 font-mono text-xs">
        {task.key}
      </span>
      <Link
        to="/tasks/$taskKey"
        params={{ taskKey: task.key }}
        className={cn(
          "min-w-0 flex-1 truncate text-sm hover:underline",
          !isOpen(task.status) && "text-muted-foreground",
        )}
      >
        {task.title}
      </Link>
      {onRemove && (
        <Hint label={t("tasks.dependencies.remove", { key: task.key })}>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("tasks.dependencies.remove", { key: task.key })}
            disabled={disabled}
            onClick={onRemove}
          >
            <XIcon />
          </Button>
        </Hint>
      )}
    </li>
  )
}
