import { useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import { type MeUpdate, NotificationKind } from "@/api/generated/model"
import {
  getGetMeQueryKey,
  useGetMe,
  useUpdateMe,
} from "@/api/generated/users/users"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { formatClock } from "@/lib/format"
import { useInstance } from "@/lib/instance"

const DEFAULT_DIGEST_AT = "07:30:00"

/** The digest's times to pick from: every half hour from 05:00 to 20:00, as the API
 *  sends them ("07:30:00"), plus `current` if it's another (set through the API). */
export function digestTimeItems(current: string) {
  const values = Array.from({ length: 31 }, (_, index) => {
    const minutes = 5 * 60 + index * 30
    const hours = String(Math.floor(minutes / 60)).padStart(2, "0")
    return `${hours}:${String(minutes % 60).padStart(2, "0")}:00`
  })
  if (!values.includes(current)) values.push(current)
  return values.sort().map((value) => ({ value, label: formatClock(value) }))
}

/** Which notifications you want, one switch per kind, which of them also come by email
 *  (mentions at once, the rest in the morning digest) and when the digest comes. Saved
 *  as you switch. */
export function NotificationSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const { mailSender } = useInstance()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const me = useGetMe()
  const updateMe = useUpdateMe()
  const off = new Set(me.data?.notifications_off ?? [])
  const digestAt = me.data?.digest_at ?? DEFAULT_DIGEST_AT
  const digestTimes = digestTimeItems(digestAt)

  const kinds: {
    kind: NotificationKind
    label: string
    description: string
  }[] = [
    {
      kind: NotificationKind.mention,
      label: t("notifications.settings.mention"),
      description: t("notifications.settings.mentionDescription"),
    },
    {
      kind: NotificationKind.assigned,
      label: t("notifications.settings.assigned"),
      description: t("notifications.settings.assignedDescription"),
    },
    {
      kind: NotificationKind.status,
      label: t("notifications.settings.status"),
      description: t("notifications.settings.statusDescription"),
    },
    {
      kind: NotificationKind.unblocked,
      label: t("notifications.settings.unblocked"),
      description: t("notifications.settings.unblockedDescription"),
    },
    {
      kind: NotificationKind.comment,
      label: t("notifications.settings.comment"),
      description: t("notifications.settings.commentDescription"),
    },
    {
      kind: NotificationKind.reaction,
      label: t("notifications.settings.reaction"),
      description: t("notifications.settings.reactionDescription"),
    },
    {
      kind: NotificationKind.due_soon,
      label: t("notifications.settings.dueSoon"),
      description: t("notifications.settings.dueSoonDescription"),
    },
    {
      kind: NotificationKind.overdue,
      label: t("notifications.settings.overdue"),
      description: t("notifications.settings.overdueDescription"),
    },
    {
      kind: NotificationKind.budget,
      label: t("notifications.settings.budget"),
      description: t("notifications.settings.budgetDescription"),
    },
    {
      kind: NotificationKind.plan_conflicts,
      label: t("notifications.settings.planConflicts"),
      description: t("notifications.settings.planConflictsDescription"),
    },
  ]

  const emails: {
    field: "email_mentions" | "email_digest"
    label: string
    description: string
  }[] = [
    {
      field: "email_mentions",
      label: t("notifications.settings.emailMentions"),
      description: t("notifications.settings.emailMentionsDescription"),
    },
    {
      field: "email_digest",
      label: t("notifications.settings.emailDigest"),
      description: t("notifications.settings.emailDigestDescription"),
    },
  ]

  async function save(data: MeUpdate) {
    try {
      await updateMe.mutateAsync({ data })
      void queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  function toggle(kind: NotificationKind, wanted: boolean) {
    const next = new Set(off)
    if (wanted) next.delete(kind)
    else next.add(kind)
    void save({ notifications_off: [...next] })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("notifications.settings.title")}</DialogTitle>
          <DialogDescription>
            {t("notifications.settings.description")}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <FieldSet>
            <FieldLegend variant="label">
              {t("notifications.settings.email")}
            </FieldLegend>
            <FieldDescription>
              {mailSender === null
                ? t("notifications.settings.emailDescriptionNoSender")
                : t("notifications.settings.emailDescription", {
                    sender: mailSender,
                  })}
            </FieldDescription>
            {emails.map((item) => (
              <Field key={item.field} orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor={`notify-${item.field}`}>
                    {item.label}
                  </FieldLabel>
                  <FieldDescription>{item.description}</FieldDescription>
                </FieldContent>
                <Switch
                  id={`notify-${item.field}`}
                  checked={me.data?.[item.field] ?? true}
                  disabled={!me.data || updateMe.isPending}
                  onCheckedChange={(checked) =>
                    void save({ [item.field]: checked })
                  }
                />
              </Field>
            ))}
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="notify-digest-at">
                  {t("notifications.settings.digestAt")}
                </FieldLabel>
                <FieldDescription>
                  {t("notifications.settings.digestAtDescription")}
                </FieldDescription>
              </FieldContent>
              <Select
                items={digestTimes}
                value={digestAt}
                onValueChange={(next) => {
                  if (next !== null && next !== digestAt)
                    void save({ digest_at: next })
                }}
                disabled={!me.data?.email_digest || updateMe.isPending}
              >
                <SelectTrigger
                  id="notify-digest-at"
                  size="sm"
                  className="w-24 font-mono"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {digestTimes.map((item) => (
                    <SelectItem
                      key={item.value}
                      value={item.value}
                      className="font-mono"
                    >
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </FieldSet>
          <FieldSeparator />
          <FieldSet>
            <FieldLegend variant="label">
              {t("notifications.settings.inApp")}
            </FieldLegend>
            {kinds.map((item) => (
              <Field key={item.kind} orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor={`notify-${item.kind}`}>
                    {item.label}
                  </FieldLabel>
                  <FieldDescription>{item.description}</FieldDescription>
                </FieldContent>
                <Switch
                  id={`notify-${item.kind}`}
                  checked={!off.has(item.kind)}
                  disabled={!me.data || updateMe.isPending}
                  onCheckedChange={(checked) => void toggle(item.kind, checked)}
                />
              </Field>
            ))}
          </FieldSet>
        </FieldGroup>
      </DialogContent>
    </Dialog>
  )
}
