import { UserRoundPlusIcon } from "lucide-react"
import { type ComponentProps, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { useListAbsences } from "@/api/generated/capacity/capacity"
import type { UserRef } from "@/api/generated/model"
import { useListUsers } from "@/api/generated/users/users"
import { Hint } from "@/components/Hint"
import {
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
} from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
  useComboboxAnchor,
} from "@/components/ui/combobox"
import { useMascot } from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"
import { vacationOn } from "@/features/team/vacation"
import { formatDayMonth } from "@/lib/format"
import { initials } from "@/lib/initials"
import { cn } from "@/lib/utils"

export function UserAvatar({
  user,
  ...props
}: { user: UserRef } & ComponentProps<typeof Avatar>) {
  return (
    // The rest of the props let it be a hint's trigger.
    <Avatar {...props}>
      {user.avatar_url && <AvatarImage src={user.avatar_url} alt="" />}
      <AvatarFallback>{initials(user.name)}</AvatarFallback>
    </Avatar>
  )
}

/** At most this many circles: with more people, the first ones and a "+N" for the rest
 *  (named on hover), so the group never gets wider than this, however many there are. */
const maxShown = 3

/** On hover the overlapping circles move apart (each a little more than the one before)
 *  so every face shows. The group always keeps room for that (`room`, by the number of
 *  circles), so the spread stays inside the button's hover box, never runs into what's
 *  next to it, and nothing around it moves. */
const spread = [
  "",
  "group-hover/avatar-group:translate-x-2.5",
  "group-hover/avatar-group:translate-x-5",
]
const room = ["", "pr-2.5", "pr-5"]
const circle = "size-6 motion-safe:transition-transform"

/** Compact avatars for lists; names are in the tooltip and for screen readers. */
export function AssigneeAvatars({ users }: { users: UserRef[] }) {
  const { t } = useTranslation()
  if (users.length === 0) {
    return (
      <Hint label={t("tasks.unassigned")}>
        <span className="flex size-6 items-center justify-center text-muted-foreground">
          <UserRoundPlusIcon aria-hidden className="size-3.5" />
          <span className="sr-only">{t("tasks.unassigned")}</span>
        </span>
      </Hint>
    )
  }
  const shown = users.length > maxShown ? users.slice(0, maxShown - 1) : users
  const rest = users.slice(shown.length)
  const circles = shown.length + (rest.length > 0 ? 1 : 0)
  return (
    <AvatarGroup
      className={room[circles - 1]}
      aria-label={t("tasks.assignedTo", {
        names: users.map((user) => user.name).join(", "),
      })}
    >
      {shown.map((user, index) => (
        <Hint key={user.id} label={user.name}>
          <UserAvatar user={user} className={cn(circle, spread[index])} />
        </Hint>
      ))}
      {rest.length > 0 && (
        <Hint label={rest.map((user) => user.name).join(", ")}>
          <AvatarGroupCount
            aria-hidden
            className={cn(circle, "text-xs", spread[shown.length])}
          >
            {t("tasks.moreAssignees", { count: rest.length })}
          </AvatarGroupCount>
        </Hint>
      )}
    </AvatarGroup>
  )
}

/** A person in an assignee list. When the task is due during their vacation, a hint says
 *  so (never a block), with Fauli's face on the avatar when he shows up ambiently. One
 *  request per due date, shared by every option, and only while the list is open. */
function AssigneeOption({
  user,
  dueDate,
}: {
  user: UserRef
  dueDate?: string | null
}) {
  const { t } = useTranslation()
  const { showAmbient } = useMascot()
  const absences = useListAbsences(
    { date_from: dueDate ?? "", date_to: dueDate ?? "" },
    { query: { enabled: Boolean(dueDate) } },
  )
  const vacation = dueDate
    ? vacationOn(absences.data ?? [], user.id, dueDate)
    : undefined
  if (!vacation || !dueDate) {
    return (
      <>
        <UserAvatar user={user} className="size-5" />
        {user.name}
      </>
    )
  }
  return (
    <>
      <span className="relative shrink-0">
        <UserAvatar user={user} className="size-5" />
        {showAmbient && (
          <span className="bg-popover absolute -right-1.5 -bottom-1 flex rounded-sm p-px">
            <Sloth pose="facevac" scale={1} decorative />
          </span>
        )}
      </span>
      <span className="ml-1 flex min-w-0 flex-col">
        <span className="truncate">{user.name}</span>
        <span className="text-muted-foreground text-xs">
          {t("mascot.team.dueHint", {
            from: formatDayMonth(vacation.start_date),
            due: formatDayMonth(dueDate),
          })}
        </span>
      </span>
    </>
  )
}

/** Multi-select of active users; `onChange` gets the full new set of ids (and the users). */
export function AssigneePicker({
  value,
  onChange,
  id,
  inputRef,
  dueDate,
}: {
  value: UserRef[]
  onChange: (userIds: string[], users: UserRef[]) => void
  id?: string
  /** The task's due date, to hint at people on vacation then. */
  dueDate?: string | null
  /** The text field, to focus it from outside (e.g. by a shortcut). */
  inputRef?: React.Ref<HTMLInputElement>
}) {
  const { t } = useTranslation()
  const users = useListUsers()
  const anchor = useComboboxAnchor()

  return (
    <Combobox
      multiple
      items={users.data ?? []}
      value={value}
      onValueChange={(next: UserRef[], details) => {
        // Base UI clears the whole selection on Escape while the list is closed; here
        // every change saves at once, so Escape (e.g. after the `a` shortcut) keeps it.
        if (details.reason === "escape-key") return
        onChange(
          next.map((user) => user.id),
          next,
        )
      }}
      itemToStringLabel={(user: UserRef) => user.name}
      isItemEqualToValue={(a: UserRef, b: UserRef) => a.id === b.id}
    >
      <ComboboxChips ref={anchor}>
        <ComboboxValue>
          {(selected: UserRef[]) =>
            selected.map((user) => (
              <ComboboxChip key={user.id} aria-label={user.name}>
                {user.name}
              </ComboboxChip>
            ))
          }
        </ComboboxValue>
        <ComboboxChipsInput
          id={id}
          ref={inputRef}
          placeholder={value.length === 0 ? t("tasks.assigneePlaceholder") : ""}
        />
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>{t("tasks.noUsersFound")}</ComboboxEmpty>
        <ComboboxList>
          {(user: UserRef) => (
            <ComboboxItem key={user.id} value={user}>
              <AssigneeOption user={user} dueDate={dueDate} />
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

const sameUsers = (a: UserRef[], b: UserRef[]) =>
  a.length === b.length &&
  a.every((user) => b.some((other) => other.id === user.id))

// Clicks and keys inside the menu (its popup too: React events bubble through portals)
// must not reach a board card, which would start dragging it.
const stop = (event: React.SyntheticEvent) => event.stopPropagation()

/** Avatars that open a searchable list of people, to change assignees in lists and on the board.
 *  Changes are saved once when the menu closes, so picking several people is one request. */
export function AssigneeMenu({
  users,
  onChange,
  dueDate,
  label,
  children = (picked) => <AssigneeAvatars users={picked} />,
}: {
  users: UserRef[]
  /** The task's due date, to hint at people on vacation then. */
  dueDate?: string | null
  /** Saves; the picked people stay shown until they're back in `users`. */
  onChange: (userIds: string[]) => Promise<unknown>
  /** The button's label; "Zuständige ändern" by default. */
  label?: string
  /** The button's content for the people picked so far; their avatars by default. */
  children?: (users: UserRef[]) => React.ReactNode
}) {
  const { t } = useTranslation()
  const allUsers = useListUsers()
  const [draft, setDraft] = useState<UserRef[] | null>(null)
  // What was sent: the selection stays on screen until the saved people are back in
  // `users`, so it doesn't flash back to the old ones in between. (The saved data reaches
  // the page a moment after the save resolves.)
  const sent = useRef<UserRef[] | null>(null)
  const settle = (picked: UserRef[]) => {
    if (sent.current !== picked) return
    sent.current = null
    setDraft((current) => (current === picked ? null : current))
  }
  useEffect(() => {
    const picked = sent.current
    if (picked && sameUsers(picked, users)) {
      sent.current = null
      setDraft((current) => (current === picked ? null : current))
    }
  }, [users])

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only stops events from bubbling; the combobox inside is the interactive part
    <span
      // Top-aligned: on the baseline, a profile photo (which has none) makes the line,
      // and with it a table row, a few pixels taller than the add-person icon does.
      className="inline-flex align-top"
      onPointerDown={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onKeyDown={stop}
      onClick={stop}
    >
      <Combobox
        multiple
        items={allUsers.data ?? []}
        value={draft ?? users}
        onValueChange={(next: UserRef[]) => setDraft(next)}
        onOpenChange={(open) => {
          if (open) {
            setDraft((current) => current ?? users)
          } else if (draft && !sameUsers(draft, users)) {
            const picked = draft
            sent.current = picked
            // If saving failed, the saved people never come: show them after a moment.
            void onChange(picked.map((user) => user.id)).finally(() =>
              setTimeout(() => settle(picked), 1000),
            )
          } else {
            setDraft(null)
          }
        }}
        itemToStringLabel={(user: UserRef) => user.name}
        isItemEqualToValue={(a: UserRef, b: UserRef) => a.id === b.id}
      >
        <ComboboxTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              // Without the chevron the combobox's trigger adds: the avatars (or the
              // add-person icon) are the button, and lists stay narrow.
              className="-ml-2 px-2 [&>svg:last-child]:hidden"
              aria-label={label ?? t("tasks.changeAssignees")}
            />
          }
        >
          {children(draft ?? users)}
        </ComboboxTrigger>
        <ComboboxContent className="w-56">
          <ComboboxInput
            showTrigger={false}
            placeholder={t("tasks.searchPeople")}
          />
          <ComboboxEmpty>{t("tasks.noUsersFound")}</ComboboxEmpty>
          <ComboboxList>
            {(user: UserRef) => (
              <ComboboxItem key={user.id} value={user}>
                <AssigneeOption user={user} dueDate={dueDate} />
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </span>
  )
}
