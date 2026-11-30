import { useTranslation } from "react-i18next"

import { useListCategories } from "@/api/generated/categories/categories"
import type { TaskRead } from "@/api/generated/model"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useTaskMutations } from "@/features/tasks/useTaskMutations"

const NONE = "none"

/** The task's category (what kind of work), apart from billable. An archived one stays
 *  shown on its tasks but isn't offered for others. */
export function CategoryField({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const { updateTask } = useTaskMutations()
  const categories = useListCategories({ include_archived: true })
  const value = task.category_id ?? NONE
  const items = [
    { value: NONE, label: t("categories.none") },
    ...(categories.data ?? [])
      .filter(
        (category) =>
          category.archived_at === null || category.id === task.category_id,
      )
      .map((category) => ({
        value: category.id,
        label:
          category.archived_at === null
            ? category.name
            : t("categories.archivedName", { name: category.name }),
      })),
  ]

  return (
    <Field>
      <FieldLabel htmlFor="category">{t("tasks.fields.category")}</FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next === null || next === value) return
          void updateTask(task.id, {
            category_id: next === NONE ? null : next,
          })
        }}
      >
        <SelectTrigger id="category" size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}
