import type { TFunction } from "i18next"
import { z } from "zod"

import {
  addFileLinkBodyNameMax as NAME_MAX,
  addFileLinkBodyUrlMax as URL_MAX,
  addFileLinkBodyUrlRegExp as URL_PATTERN,
} from "@/api/generated/zod/files/files.zod"

export interface LinkFormValues {
  url: string
  name: string
}

export const linkFormDefaults: LinkFormValues = { url: "", name: "" }

/** A link's address (https, e.g. Google Drive) and an optional name, with the backend's
 *  limits. */
export function linkFormSchema(t: TFunction) {
  return z.object({
    url: z
      .string()
      .trim()
      .min(1, t("files.link.urlRequired"))
      .max(URL_MAX, t("files.link.urlInvalid"))
      .regex(URL_PATTERN, t("files.link.urlInvalid")),
    name: z
      .string()
      .trim()
      .max(NAME_MAX, t("files.link.nameTooLong", { max: NAME_MAX })),
  }) satisfies z.ZodType<LinkFormValues>
}
