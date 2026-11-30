import type { TFunction } from "i18next"
import { z } from "zod"

import type { CategoryRead } from "@/api/generated/model"
import { createCategoryBodyNameMax as NAME_MAX } from "@/api/generated/zod/categories/categories.zod"

export function categoryFormSchema(t: TFunction) {
  return z.object({
    name: z
      .string()
      .trim()
      .min(1, t("categories.form.nameRequired"))
      .max(NAME_MAX, t("categories.form.nameTooLong", { max: NAME_MAX })),
  })
}

/** Active ones first, then archived, each by name (as the API sorts them). */
export function activeFirst(categories: CategoryRead[]): CategoryRead[] {
  return [
    ...categories.filter((category) => category.archived_at === null),
    ...categories.filter((category) => category.archived_at !== null),
  ]
}
