import { useQueryClient } from "@tanstack/react-query"
import {
  BellIcon,
  BotIcon,
  CalendarDaysIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  CodeIcon,
  GitPullRequestIcon,
  KeyboardIcon,
  LanguagesIcon,
  LogOutIcon,
  PaletteIcon,
} from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import { useSignOut } from "@/api/generated/auth/auth"
import type { UserLocale } from "@/api/generated/model"
import {
  getGetMeQueryKey,
  useGetMe,
  useUpdateMe,
} from "@/api/generated/users/users"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
} from "@/components/ui/sidebar"
import { CalendarDialog } from "@/features/calendar/CalendarDialog"
import { GithubDialog } from "@/features/github/GithubDialog"
import {
  type MascotPreference,
  mascotPreferences,
  setMascotSettings,
  useMascotSettings,
} from "@/features/mascot/preference"
import { Sloth } from "@/features/mascot/Sloth"
import { NotificationSettingsDialog } from "@/features/notifications/NotificationSettingsDialog"
import { ClaudeAccessDialog } from "@/features/tokens/ClaudeAccessDialog"
import { languages, setLanguage } from "@/i18n"
import {
  type SidebarStyle,
  setAppearance,
  sidebarStyles,
  type ThemeMode,
  themeModes,
  useAppearance,
} from "@/lib/appearance"
import { initials } from "@/lib/initials"
import { useInstance } from "@/lib/instance"
import { setShortcutsOverviewOpen } from "@/lib/shortcuts"

/** The signed-in user, with the language, appearance (incl. Fauli), notification and
 * shortcut settings. The language, notifications and shortcuts are stored in the profile,
 * the appearance and Fauli per browser. */
export function UserMenu() {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const me = useGetMe()
  const updateMe = useUpdateMe()
  const signOut = useSignOut()
  const locale = me.data?.locale
  const appearance = useAppearance()
  const mascot = useMascotSettings()
  const { sourceUrl } = useInstance()
  const [notificationSettings, setNotificationSettings] = useState(false)
  const [claudeAccess, setClaudeAccess] = useState(false)
  const [calendar, setCalendar] = useState(false)
  const [github, setGithub] = useState(false)

  // The profile wins over the browser's cached choice (e.g. after switching on another device).
  useEffect(() => {
    if (locale && locale !== i18n.resolvedLanguage) void setLanguage(locale)
  }, [locale, i18n])

  async function changeLanguage(language: UserLocale) {
    const previous = i18n.resolvedLanguage
    await setLanguage(language)
    try {
      await updateMe.mutateAsync({ data: { locale: language } })
      void queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() })
    } catch (error) {
      if (previous) await setLanguage(previous as UserLocale)
      toast.error(errorMessage(error))
    }
  }

  async function changeShortcuts(on: boolean) {
    try {
      await updateMe.mutateAsync({ data: { keyboard_shortcuts: on } })
      void queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  async function leave() {
    try {
      await signOut.mutateAsync()
      // A fresh start: no other person's data stays in the cache or the open streams.
      window.location.assign("/")
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  if (!me.data) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuSkeleton showIcon />
        </SidebarMenuItem>
      </SidebarMenu>
    )
  }

  const user = me.data
  const labels: Record<UserLocale, string> = {
    de: t("language.de"),
    en: t("language.en"),
  }
  const modeLabels: Record<ThemeMode, string> = {
    light: t("appearance.mode.light"),
    dark: t("appearance.mode.dark"),
    system: t("appearance.mode.system"),
  }
  const sidebarLabels: Record<SidebarStyle, string> = {
    light: t("appearance.sidebar.light"),
    teal: t("appearance.sidebar.teal"),
  }
  const mascotLabels: Record<MascotPreference, string> = {
    always: t("mascot.preference.always"),
    successes: t("mascot.preference.successes"),
    off: t("mascot.preference.off"),
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                aria-label={t("userMenu.label", { name: user.name })}
              />
            }
          >
            <Avatar className="size-8">
              {user.avatar_url && <AvatarImage src={user.avatar_url} alt="" />}
              <AvatarFallback>{initials(user.name)}</AvatarFallback>
            </Avatar>
            <span className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">{user.name}</span>
              <span className="text-sidebar-foreground/70 truncate text-xs">
                {user.email}
              </span>
            </span>
            <ChevronsUpDownIcon className="ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{user.email}</DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <LanguagesIcon />
                {t("language.label")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {languages.map((language) => (
                  <DropdownMenuItem
                    key={language}
                    // Settings keep the menu open, to try one after another.
                    closeOnClick={false}
                    onClick={() => void changeLanguage(language)}
                  >
                    {labels[language]}
                    {i18n.resolvedLanguage === language && (
                      <CheckIcon className="ml-auto" />
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <PaletteIcon />
                {t("appearance.label")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-44">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    {t("appearance.mode.label")}
                  </DropdownMenuLabel>
                  {themeModes.map((mode) => (
                    <DropdownMenuItem
                      key={mode}
                      closeOnClick={false}
                      onClick={() => setAppearance({ mode })}
                    >
                      {modeLabels[mode]}
                      {appearance.mode === mode && (
                        <CheckIcon className="ml-auto" />
                      )}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    {t("appearance.sidebar.label")}
                  </DropdownMenuLabel>
                  {sidebarStyles.map((sidebar) => (
                    <DropdownMenuItem
                      key={sidebar}
                      closeOnClick={false}
                      onClick={() => setAppearance({ sidebar })}
                    >
                      {sidebarLabels[sidebar]}
                      {appearance.sidebar === sidebar && (
                        <CheckIcon className="ml-auto" />
                      )}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="flex items-center gap-2">
                    <Sloth pose="face" scale={2} decorative />
                    {t("mascot.label")}
                  </DropdownMenuLabel>
                  {mascotPreferences.map((preference) => (
                    <DropdownMenuItem
                      key={preference}
                      closeOnClick={false}
                      onClick={() => setMascotSettings({ mascot: preference })}
                    >
                      {mascotLabels[preference]}
                      {mascot.mascot === preference && (
                        <CheckIcon className="ml-auto" />
                      )}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuCheckboxItem
                    checked={mascot.endOfDayToast}
                    onCheckedChange={(endOfDayToast) =>
                      setMascotSettings({ endOfDayToast })
                    }
                  >
                    {t("mascot.endOfDayToast")}
                  </DropdownMenuCheckboxItem>
                </DropdownMenuGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem onClick={() => setNotificationSettings(true)}>
              <BellIcon />
              {t("notifications.settings.menu")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setClaudeAccess(true)}>
              <BotIcon />
              {t("claudeAccess.menu")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setCalendar(true)}>
              <CalendarDaysIcon />
              {t("calendar.menu")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setGithub(true)}>
              <GitPullRequestIcon />
              {t("github.menu")}
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <KeyboardIcon />
                {t("shortcuts.menu.label")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-44">
                {[true, false].map((on) => (
                  <DropdownMenuItem
                    key={String(on)}
                    closeOnClick={false}
                    onClick={() => void changeShortcuts(on)}
                  >
                    {on ? t("shortcuts.menu.on") : t("shortcuts.menu.off")}
                    {user.keyboard_shortcuts === on && (
                      <CheckIcon className="ml-auto" />
                    )}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                {/* Also while they're off, so people can see what they'd get. */}
                <DropdownMenuItem
                  onClick={() => setShortcutsOverviewOpen(true)}
                >
                  {t("shortcuts.menu.overview")}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            {/* The AGPL's offer of the source code to everyone using kapok. */}
            {sourceUrl !== null && (
              <DropdownMenuItem
                render={<a href={sourceUrl} target="_blank" rel="noreferrer" />}
              >
                <CodeIcon />
                {t("userMenu.source")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => void leave()}>
              <LogOutIcon />
              {t("auth.signOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <NotificationSettingsDialog
          open={notificationSettings}
          onOpenChange={setNotificationSettings}
        />
        <ClaudeAccessDialog
          open={claudeAccess}
          onOpenChange={setClaudeAccess}
        />
        <CalendarDialog open={calendar} onOpenChange={setCalendar} />
        <GithubDialog open={github} onOpenChange={setGithub} />
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
