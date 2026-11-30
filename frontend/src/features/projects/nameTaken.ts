import type { AnyFieldLikeMetaBase } from "@tanstack/react-form"

import { errorCode } from "@/api/errors"

/** What `showNameTaken` needs of a form: a field called `name`. */
interface FormWithName {
  setFieldMeta: (
    field: "name",
    updater: (meta: AnyFieldLikeMetaBase) => AnyFieldLikeMetaBase,
  ) => void
}

/** Shows a taken project or template name on the name field, where it belongs. Returns
 *  false for any other error, which the caller shows as a toast. */
export function showNameTaken(
  form: FormWithName,
  error: unknown,
  message: string,
): boolean {
  const code = errorCode(error)
  if (code !== "project_name_taken" && code !== "template_name_taken") {
    return false
  }
  form.setFieldMeta("name", (meta) => ({
    ...meta,
    errorMap: { ...meta.errorMap, onSubmit: { message } },
  }))
  return true
}
