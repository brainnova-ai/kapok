import { useQueryClient } from "@tanstack/react-query"
import { CopyIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { ApiTokenRead } from "@/api/generated/model"
import {
  getListTokensQueryKey,
  useCreateToken,
  useListTokens,
  useUpdateToken,
} from "@/api/generated/tokens/tokens"
import { Hint } from "@/components/Hint"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { formatDate, formatDateTime } from "@/lib/format"

/** The command that connects Claude Code to this app with a token. */
export function setupCommand(origin: string, token: string): string {
  return `claude mcp add --scope user --transport http kapok ${origin}/api/mcp/ --header "Authorization: Bearer ${token}"`
}

/** Your personal access tokens for Claude (MCP): create one, see it once with the setup
 *  command, revoke it. Also says what Claude can do and see with it (docs/mcp.md). */
export function ClaudeAccessDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const tokens = useListTokens({ query: { enabled: open } })
  const create = useCreateToken()
  const [name, setName] = useState("")
  // The new token's secret: shown until the dialog closes, never again.
  const [created, setCreated] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<ApiTokenRead | null>(null)

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: getListTokensQueryKey() })

  async function createToken() {
    try {
      const token = await create.mutateAsync({ data: { name } })
      setCreated(token.token)
      setName("")
      await refresh()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) setCreated(null)
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("claudeAccess.title")}</DialogTitle>
          <DialogDescription>{t("claudeAccess.description")}</DialogDescription>
        </DialogHeader>

        <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
          <li>{t("claudeAccess.can")}</li>
          <li>{t("claudeAccess.sees")}</li>
          <li>{t("claudeAccess.never")}</li>
        </ul>

        {/* Without a token: Claude signs in here (backend oauth/). */}
        <div className="bg-muted/50 flex flex-col gap-1 rounded-md border p-3 text-sm">
          <span className="font-medium">{t("claudeAccess.connector")}</span>
          <span className="text-muted-foreground">
            {t("claudeAccess.connectorHint")}
          </span>
          <code className="font-mono text-xs break-all">
            {window.location.origin}/api/mcp/
          </code>
        </div>

        {created ? (
          <NewToken token={created} />
        ) : (
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (name.trim()) void createToken()
            }}
          >
            <Field className="flex-1">
              <FieldLabel htmlFor="token-name">
                {t("claudeAccess.name")}
              </FieldLabel>
              <Input
                id="token-name"
                value={name}
                maxLength={100}
                placeholder={t("claudeAccess.namePlaceholder")}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              <PlusIcon data-icon="inline-start" />
              {t("claudeAccess.create")}
            </Button>
          </form>
        )}

        <div className="flex flex-col gap-1">
          <h3 className="text-muted-foreground text-xs font-medium">
            {t("claudeAccess.yours")}
          </h3>
          {tokens.data && tokens.data.length > 0 ? (
            <ul className="divide-y border-y text-sm">
              {tokens.data.map((token) => (
                <li key={token.id} className="flex items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {token.name}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {t("claudeAccess.createdOn", {
                      date: formatDate(token.created_at),
                    })}
                    {" · "}
                    {token.last_used_at
                      ? t("claudeAccess.lastUsed", {
                          date: formatDateTime(token.last_used_at),
                        })
                      : t("claudeAccess.neverUsed")}
                  </span>
                  <Hint label={t("claudeAccess.revoke", { name: token.name })}>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("claudeAccess.revoke", {
                        name: token.name,
                      })}
                      onClick={() => setRevoking(token)}
                    >
                      <Trash2Icon />
                    </Button>
                  </Hint>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">
              {t("claudeAccess.none")}
            </p>
          )}
        </div>
      </DialogContent>
      <RevokeDialog
        token={revoking}
        onDone={() => {
          setRevoking(null)
          void refresh()
        }}
      />
    </Dialog>
  )
}

/** The new token with the ready-made setup command, both to copy. */
function NewToken({ token }: { token: string }) {
  const { t } = useTranslation()
  const command = setupCommand(window.location.origin, token)

  async function copy(text: string) {
    try {
      // Missing outside a secure context (plain http on another host than localhost).
      await navigator.clipboard.writeText(text)
    } catch {
      toast.error(t("claudeAccess.copyFailed"))
      return
    }
    toast.success(t("claudeAccess.copied"))
  }

  return (
    <div className="bg-muted/50 flex flex-col gap-3 rounded-lg border p-3">
      <Field>
        <FieldLabel htmlFor="new-token">{t("claudeAccess.token")}</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="new-token"
            readOnly
            value={token}
            className="font-mono text-xs"
          />
          <Hint label={t("claudeAccess.copy")}>
            <Button
              variant="outline"
              size="icon"
              aria-label={t("claudeAccess.copy")}
              onClick={() => void copy(token)}
            >
              <CopyIcon />
            </Button>
          </Hint>
        </div>
        <FieldDescription>{t("claudeAccess.onlyNow")}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel>{t("claudeAccess.setup")}</FieldLabel>
        <div className="flex gap-2">
          <code className="bg-background min-w-0 flex-1 rounded-md border p-2 font-mono text-xs break-all">
            {command}
          </code>
          <Hint label={t("claudeAccess.copyCommand")}>
            <Button
              variant="outline"
              size="icon"
              aria-label={t("claudeAccess.copyCommand")}
              onClick={() => void copy(command)}
            >
              <CopyIcon />
            </Button>
          </Hint>
        </div>
      </Field>
    </div>
  )
}

/** Asks before revoking: it can't be undone, and Claude loses access right away. */
function RevokeDialog({
  token,
  onDone,
}: {
  token: ApiTokenRead | null
  onDone: () => void
}) {
  const { t } = useTranslation()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateToken()

  async function revoke() {
    if (!token) return
    try {
      await update.mutateAsync({ tokenId: token.id, data: { archived: true } })
      toast.success(t("claudeAccess.revoked", { name: token.name }))
    } catch (error) {
      toast.error(errorMessage(error))
    }
    onDone()
  }

  return (
    <AlertDialog
      open={token !== null}
      onOpenChange={(open) => {
        if (!open) onDone()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("claudeAccess.revokeTitle", { name: token?.name ?? "" })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("claudeAccess.revokeDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => void revoke()}
          >
            {t("claudeAccess.revokeConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
