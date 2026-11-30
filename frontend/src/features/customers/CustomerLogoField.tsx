import { useQueryClient } from "@tanstack/react-query"
import { ImageUpIcon, RefreshCwIcon, Trash2Icon } from "lucide-react"
import { useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { errorCode, useApiErrorMessage } from "@/api/errors"
import {
  getGetCustomerQueryKey,
  getListCustomersQueryKey,
  useGetCustomer,
  useRefreshCustomerLogo,
  useUpdateCustomer,
} from "@/api/generated/customers/customers"
import { useUploadFile } from "@/api/generated/files/files"
import { getListProjectsQueryKey } from "@/api/generated/projects/projects"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"

/** The customer's logo in the edit dialog: shown, replaced by an upload, fetched again
 *  from the website, or removed. Each acts at once (not with the form's Save). */
export function CustomerLogoField({ customerId }: { customerId: string }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const customer = useGetCustomer(customerId)
  const update = useUpdateCustomer()
  const refresh = useRefreshCustomerLogo()
  const upload = useUploadFile()
  const input = useRef<HTMLInputElement>(null)
  const busy = update.isPending || refresh.isPending || upload.isPending
  const data = customer.data

  function refetch() {
    // Names with logos show in many lists: projects carry their customer's.
    void Promise.all([
      queryClient.invalidateQueries({
        queryKey: getGetCustomerQueryKey(customerId),
      }),
      queryClient.invalidateQueries({ queryKey: getListCustomersQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getListProjectsQueryKey() }),
    ])
  }

  async function act(action: () => Promise<unknown>) {
    try {
      await action()
      refetch()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  async function uploadLogo(file: File) {
    try {
      const stored = await upload.mutateAsync({ data: { file } })
      await update.mutateAsync({
        customerId,
        data: { logo_file_id: stored.id },
      })
      refetch()
    } catch (error) {
      // The upload's own messages speak of texts and attachments; here it's the logo.
      const code = errorCode(error)
      toast.error(
        code === "file_type_unsupported"
          ? t("customers.logo.unsupported")
          : code === "file_too_large"
            ? t("customers.logo.tooLarge")
            : errorMessage(error),
      )
    }
  }

  return (
    <Field>
      <FieldLabel>{t("customers.logo.label")}</FieldLabel>
      <div className="flex items-center gap-3">
        <div className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-lg border">
          {data?.logo_url ? (
            <img
              src={data.logo_url}
              alt={t("customers.logo.alt", { name: data.name })}
              className="size-8 rounded-sm object-contain"
            />
          ) : (
            <span className="text-muted-foreground text-xs">–</span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !data}
            onClick={() => input.current?.click()}
          >
            <ImageUpIcon data-icon="inline-start" />
            {t("customers.logo.upload")}
          </Button>
          {data?.website && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(() => refresh.mutateAsync({ customerId }))
              }
            >
              <RefreshCwIcon data-icon="inline-start" />
              {t("customers.logo.refresh")}
            </Button>
          )}
          {data?.logo_url && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  update.mutateAsync({
                    customerId,
                    data: { logo_file_id: null },
                  }),
                )
              }
            >
              <Trash2Icon data-icon="inline-start" />
              {t("customers.logo.remove")}
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (file) void uploadLogo(file)
          }}
        />
      </div>
      <FieldDescription>
        {data?.logo_url && !data.logo_from_website
          ? t("customers.logo.uploadedDescription")
          : t("customers.logo.description")}
      </FieldDescription>
    </Field>
  )
}
