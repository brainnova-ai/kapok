import type { QueryClient } from "@tanstack/react-query"
import { ReactQueryDevtools } from "@tanstack/react-query-devtools"
import {
  createRootRouteWithContext,
  Outlet,
  useLocation,
} from "@tanstack/react-router"
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools"
import { useTranslation } from "react-i18next"

import { ApiError } from "@/api/fetcher"
import { useGetMe } from "@/api/generated/users/users"
import { useLiveUpdates } from "@/api/liveUpdates"
import { AppSidebar } from "@/components/AppSidebar"
import { ImagePreview } from "@/components/ImagePreview"
import { SaveIndicator } from "@/components/SaveIndicator"
import { AppShortcuts } from "@/components/Shortcuts"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppLoading } from "@/features/auth/AppLoading"
import { AppUnavailable } from "@/features/auth/AppUnavailable"
import { SignInPage } from "@/features/auth/SignInPage"
import { useCalendarResult } from "@/features/calendar/useCalendarResult"
import { NotFoundPage } from "@/features/errors/NotFoundPage"
import { FeedbackButton } from "@/features/feedback/FeedbackButton"
import { DoneDrop } from "@/features/mascot/DoneDrop"
import { NotificationBell } from "@/features/notifications/NotificationBell"
import { NotificationToasts } from "@/features/notifications/NotificationToasts"
import { useUnreadInTitle } from "@/features/notifications/useUnreadInTitle"
import { CommandPalette } from "@/features/search/CommandPalette"
import { SearchButton } from "@/features/search/SearchButton"
import { HeaderTimer } from "@/features/time/HeaderTimer"

export interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: () => <NotFoundPage />,
})

/** The app for whoever is signed in, the sign-in page for everyone else. */
function RootLayout() {
  const me = useGetMe()
  if (me.isPending) return <AppLoading />
  if (me.error instanceof ApiError && me.error.status === 401) {
    return <SignInPage />
  }
  // Only before the first answer: a later failed refetch keeps the app as it is.
  if (me.data === undefined) {
    return <AppUnavailable onRetry={() => void me.refetch()} />
  }
  return <SignedIn />
}

/** The app; connecting Claude (/oauth/…) is a page of its own, without the app around it. */
function SignedIn() {
  const pathname = useLocation({ select: (location) => location.pathname })
  if (pathname.startsWith("/oauth/")) return <Outlet />
  return <AppLayout />
}

function AppLayout() {
  const { t } = useTranslation()
  useLiveUpdates()
  // Back from connecting the Google Calendar: says how it went.
  useCalendarResult()
  useUnreadInTitle()

  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar />
        {/* The bar stays put; only the page below it scrolls, so the timer is always in view. */}
        <SidebarInset className="h-svh overflow-hidden">
          <div
            className="flex h-12 shrink-0 items-center gap-4 border-b px-4"
            data-feedback="topbar"
            data-feedback-label={t("feedback.areas.topbar")}
          >
            <SidebarTrigger aria-label={t("nav.toggleSidebar")} />
            <SearchButton />
            <div className="ml-auto flex min-w-0 items-center gap-2">
              <SaveIndicator />
              <HeaderTimer />
              <FeedbackButton />
              <NotificationBell />
              {/* In the bar, so it covers neither the timer nor the user menu. */}
              {import.meta.env.DEV && (
                <ReactQueryDevtools buttonPosition="relative" />
              )}
            </div>
          </div>
          <div
            id="app-content"
            data-scroll-restoration-id="app-content"
            className="flex min-h-0 flex-1 flex-col overflow-y-auto"
          >
            <Outlet />
          </div>
          {/* Fauli after a task was marked Done, over the content's top right. */}
          <DoneDrop />
        </SidebarInset>
      </SidebarProvider>
      <Toaster />
      <NotificationToasts />
      <ImagePreview />
      <CommandPalette />
      <AppShortcuts />
      {import.meta.env.DEV && (
        <TanStackRouterDevtools position="bottom-right" />
      )}
    </TooltipProvider>
  )
}
