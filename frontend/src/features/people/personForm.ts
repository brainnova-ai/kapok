import type { TFunction } from "i18next"
import { z } from "zod"

import type { UserRead, UserRole } from "@/api/generated/model"
import {
  createUserBodyEmailMax as EMAIL_MAX,
  createUserBodyNameMax as NAME_MAX,
} from "@/api/generated/zod/users/users.zod"

export interface PersonFormValues {
  email: string
  name: string
  role: UserRole
}

export function personFormDefaults(person?: UserRead): PersonFormValues {
  return {
    email: person?.email ?? "",
    name: person?.name ?? "",
    role: person?.role ?? "member",
  }
}

/** Form validation with the backend's limits (from the generated schema) and translated
 *  messages. The address can't change once someone is added, so only new people need one:
 *  of the Workspace whose Google accounts sign in (`domain`, the backend's
 *  GOOGLE_DOMAIN), or any address without one (local development). */
export function personFormSchema(
  t: TFunction,
  { isNew, domain }: { isNew: boolean; domain: string | null },
) {
  const invalid =
    domain === null
      ? t("people.form.emailInvalidAnyDomain")
      : t("people.form.emailInvalid", { domain })
  const email = z
    .string()
    .trim()
    .max(EMAIL_MAX, invalid)
    .refine(
      (value) =>
        !isNew ||
        (domain === null
          ? /^[^@\s]+@[^@\s]+$/.test(value)
          : value.toLowerCase().endsWith(`@${domain.toLowerCase()}`) &&
            value.length > domain.length + 1 &&
            !/\s/.test(value)),
      invalid,
    )
  return z.object({
    email,
    name: z
      .string()
      .trim()
      .min(1, t("people.form.nameRequired"))
      .max(NAME_MAX, t("people.form.nameTooLong", { max: NAME_MAX })),
    role: z.enum(["admin", "member"]),
  }) satisfies z.ZodType<PersonFormValues>
}

/** Active people first (by name, as the API sends them), then those who left. */
export function activeFirst(people: UserRead[]): UserRead[] {
  return people.toSorted((a, b) => Number(!a.active) - Number(!b.active))
}
