import { brand } from "@brand/brand"
import { Link, useMatchRoute } from "@tanstack/react-router"
import { cn } from "cn"
import {
  BuildingIcon,
  ChartColumnIcon,
  ChartGanttIcon,
  ChevronRightIcon,
  ClockIcon,
  EuroIcon,
  FolderKanbanIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PlusIcon,
  StarIcon,
  TagIcon,
  UserCogIcon,
  UsersIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import type { ProjectRead } from "@/api/generated/model"
import { useListProjects } from "@/api/generated/projects/projects"
import { Hint } from "@/components/Hint"
import { UserMenu } from "@/components/UserMenu"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Separator } from "@/components/ui/separator"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"
import { CustomerLogo } from "@/features/customers/CustomerLogo"
import { KapokEgg } from "@/features/mascot/KapokEgg"
import { Sloth } from "@/features/mascot/Sloth"
import { NotificationBell } from "@/features/notifications/NotificationBell"
import { ProjectDot } from "@/features/projects/color"
import { ProjectFormDialog } from "@/features/projects/ProjectFormDialog"
import { openPalette } from "@/features/search/palette"
import { useIsAdmin } from "@/hooks/use-is-admin"
import {
  type NavGroupKey,
  setNavGroupOpen,
  useNavGroupOpen,
} from "@/lib/sidebarGroups"
import {
  type CustomerGroup,
  groupByCustomer,
  setCustomerOpen,
  setProjectsOpen,
  useCustomerOpen,
  useProjectsOpen,
} from "@/lib/sidebarProjects"

type NavItem = {
  to:
    | "/my-work"
    | "/timesheet"
    | "/planning"
    | "/team"
    | "/reports"
    | "/customers"
    | "/cost-rates"
    | "/people"
    | "/categories"
    | "/favorites"
    | "/feedback"
  label: string
  icon: typeof ListChecksIcon
}

export function AppSidebar() {
  const { t } = useTranslation()
  const matchRoute = useMatchRoute()
  const projects = useListProjects()
  const [creatingProject, setCreatingProject] = useState(false)
  const projectsOpen = useProjectsOpen()
  const { isAdmin } = useIsAdmin()
  const { state, isMobile } = useSidebar()
  // Whether the project list is visible: open, and the sidebar not collapsed to icons.
  const listShown = projectsOpen && (isMobile || state === "expanded")
  const iconsOnly = !isMobile && state === "collapsed"
  const list = useRef<HTMLUListElement>(null)
  const active = projects.data?.find((project) =>
    matchRoute({
      to: "/projects/$projectKey",
      params: { projectKey: project.key },
    }),
  )
  const activeProject = active?.key
  const activeCustomerOpen = useCustomerOpen(active?.customer?.id ?? "")

  const onProjects = Boolean(matchRoute({ to: "/projects", fuzzy: true }))
  useEffect(() => {
    if (onProjects) setProjectsOpen(true)
  }, [onProjects])

  // A project opened from elsewhere (e.g. My work) shows under its customer, scrolled
  // into view in a long sidebar.
  const activeCustomer = active?.customer?.id
  useEffect(() => {
    if (activeCustomer) setCustomerOpen(activeCustomer, true)
  }, [activeCustomer])
  useEffect(() => {
    if (activeProject && listShown && activeCustomerOpen)
      list.current
        ?.querySelector("[data-active]")
        ?.scrollIntoView({ block: "nearest" })
  }, [activeProject, listShown, activeCustomerOpen])

  const mine: NavItem[] = [
    { to: "/my-work", label: t("nav.myWork"), icon: ListChecksIcon },
    { to: "/timesheet", label: t("nav.timesheet"), icon: ClockIcon },
    { to: "/favorites", label: t("nav.favorites"), icon: StarIcon },
  ]
  const team: NavItem[] = [
    { to: "/planning", label: t("nav.planning"), icon: ChartGanttIcon },
    { to: "/team", label: t("nav.team"), icon: UsersIcon },
  ]
  const manage: NavItem[] = [
    { to: "/reports", label: t("nav.reports"), icon: ChartColumnIcon },
    { to: "/customers", label: t("nav.customers"), icon: BuildingIcon },
    // Internal costs and who may sign in: admins only.
    ...(isAdmin
      ? [
          {
            to: "/cost-rates" as const,
            label: t("nav.costRates"),
            icon: EuroIcon,
          },
          {
            to: "/categories" as const,
            label: t("nav.categories"),
            icon: TagIcon,
          },
          { to: "/people" as const, label: t("nav.people"), icon: UserCogIcon },
        ]
      : []),
    // Feedback on kapok, for everyone.
    { to: "/feedback", label: t("nav.feedback"), icon: MessageSquareIcon },
  ]

  const navGroup = (
    key: NavGroupKey,
    label: string,
    items: NavItem[],
    className?: string,
    action?: ReactNode,
  ) => (
    <NavGroup
      key={key}
      groupKey={key}
      label={label}
      className={className}
      // Its page open: the group shows it, even when folded.
      active={items.some((item) =>
        Boolean(matchRoute({ to: item.to, fuzzy: true })),
      )}
      iconsOnly={iconsOnly}
      action={action}
    >
      {/* Same spacing as the project list, so hover and active highlights never touch. */}
      <SidebarMenu className="gap-1">
        {items.map((item) => (
          <SidebarMenuItem key={item.to}>
            <SidebarMenuButton
              render={<Link to={item.to} />}
              isActive={Boolean(matchRoute({ to: item.to, fuzzy: true }))}
              tooltip={item.label}
            >
              <item.icon />
              <span>{item.label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </NavGroup>
  )

  return (
    <Sidebar
      collapsible="icon"
      aria-label={t("nav.main")}
      data-feedback="sidebar"
    >
      <SidebarHeader>
        {/* The lockup: the organization's wordmark | kapok (brand/types.ts), or Fauli and
            kapok. Collapsed, only the start of the wordmark (or Fauli) shows. */}
        <Link
          to="/my-work"
          aria-label={t("nav.myWork")}
          className="flex items-center gap-2.5 px-2 pt-2.5 pb-1.5"
        >
          {brand.wordmark ? (
            <>
              {/* The light wordmark on dark grounds: dark mode or the teal sidebar. */}
              <img
                src={brand.wordmark.onLight}
                alt={brand.name}
                className="sidebar-teal:hidden h-5 shrink-0 dark:hidden"
              />
              <img
                src={brand.wordmark.onDark}
                alt=""
                className="sidebar-teal:block hidden h-5 shrink-0 dark:block"
              />
              <Separator
                orientation="vertical"
                className="bg-sidebar-foreground/25 h-4 data-vertical:self-center group-data-[collapsible=icon]:hidden"
              />
            </>
          ) : (
            <Sloth pose="face" scale={2} decorative />
          )}
          <span aria-hidden className="group-data-[collapsible=icon]:hidden">
            <KapokEgg>
              <span className="bg-sidebar text-sidebar-foreground block text-[17px] leading-5 tracking-tight">
                {t("app.product")}
              </span>
            </KapokEgg>
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        {navGroup(
          "mine",
          t("nav.groups.mine"),
          mine,
          undefined,
          // A new task in any project: the palette asks for the project, then the title
          // (the same as Ctrl+K → "Neue Aufgabe" or the `c` key).
          <>
            <NotificationBell place="sidebar" />
            <Hint label={t("nav.newTask")}>
              <SidebarGroupAction
                className="right-9"
                aria-label={t("nav.newTask")}
                onClick={() => openPalette({ kind: "newTask" })}
              >
                <PlusIcon />
              </SidebarGroupAction>
            </Hint>
          </>,
        )}
        {navGroup("team", t("nav.groups.team"), team)}
        {/* "Projekte": all projects, then the customers by name, each showing its projects
            when clicked (remembered per browser); with more than fit, the whole sidebar
            scrolls (a list scrolling on its own showed only a few rows on laptop screens).
            Folded, or collapsed to icons (which has no titles), only "Alle Projekte"
            remains. */}
        <Collapsible
          open={projectsOpen || iconsOnly}
          onOpenChange={setProjectsOpen}
          render={<SidebarGroup className="shrink-0" />}
        >
          <SidebarGroupLabel
            render={<CollapsibleTrigger />}
            className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground w-full justify-between"
          >
            {t("nav.projects")}
            <ChevronRightIcon
              className={cn(
                "transition-transform",
                projectsOpen && "rotate-90",
              )}
            />
          </SidebarGroupLabel>
          {/* A new project, like the "+" next to "Mein Bereich" for a new task. */}
          <Hint label={t("projects.new")}>
            <SidebarGroupAction
              className="right-9"
              aria-label={t("projects.new")}
              onClick={() => setCreatingProject(true)}
            >
              <PlusIcon />
            </SidebarGroupAction>
          </Hint>
          <CollapsibleContent>
            <SidebarGroupContent>
              <SidebarMenu className="gap-1" ref={list}>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link to="/projects" />}
                    // With the list hidden, it stands in for the current project.
                    isActive={Boolean(
                      matchRoute({ to: "/projects", fuzzy: !listShown }),
                    )}
                    tooltip={t("nav.allProjects")}
                  >
                    <FolderKanbanIcon />
                    <span>{t("nav.allProjects")}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                {projects.isPending
                  ? [1, 2, 3].map((row) => (
                      <SidebarMenuItem key={row}>
                        <SidebarMenuSkeleton />
                      </SidebarMenuItem>
                    ))
                  : groupByCustomer(projects.data ?? []).map((group) => (
                      <CustomerItem
                        key={group.customer.id}
                        group={group}
                        activeProject={activeProject}
                      />
                    ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </CollapsibleContent>
        </Collapsible>
        {navGroup("manage", t("nav.groups.manage"), manage, "mt-3")}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
      <ProjectFormDialog
        open={creatingProject}
        onOpenChange={setCreatingProject}
      />
    </Sidebar>
  )
}

/** A titled group of pages that folds away (remembered per browser). Going to one of its
 *  pages opens it again; the icon-only sidebar, which has no titles, always shows it. */
function NavGroup({
  groupKey,
  label,
  active,
  iconsOnly,
  className,
  action,
  children,
}: {
  groupKey: NavGroupKey
  label: string
  active: boolean
  iconsOnly: boolean
  className?: string
  /** A button next to the fold arrow, e.g. the "+" for a new task. */
  action?: ReactNode
  children: ReactNode
}) {
  const stored = useNavGroupOpen(groupKey)
  const open = stored || iconsOnly
  // Opened by going to one of its pages (not kept open while there: it still folds).
  useEffect(() => {
    if (active) setNavGroupOpen(groupKey, true)
  }, [active, groupKey])
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => setNavGroupOpen(groupKey, next)}
      render={<SidebarGroup className={cn("shrink-0", className)} />}
    >
      <SidebarGroupLabel
        render={<CollapsibleTrigger />}
        className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground w-full justify-between"
      >
        {label}
        <ChevronRightIcon
          className={cn("transition-transform", open && "rotate-90")}
        />
      </SidebarGroupLabel>
      {action}
      <CollapsibleContent>
        <SidebarGroupContent>{children}</SidebarGroupContent>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** A customer in the sidebar's project list: its name folds its projects open and away. */
function CustomerItem({
  group,
  activeProject,
}: {
  group: CustomerGroup<ProjectRead>
  activeProject: string | undefined
}) {
  const open = useCustomerOpen(group.customer.id)
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => setCustomerOpen(group.customer.id, next)}
      render={
        <SidebarMenuItem className="group-data-[collapsible=icon]:hidden" />
      }
    >
      <SidebarMenuButton render={<CollapsibleTrigger />}>
        <ChevronRightIcon
          className={cn("transition-transform", open && "rotate-90")}
        />
        <CustomerLogo customer={group.customer} />
        <span>{group.customer.name}</span>
      </SidebarMenuButton>
      <CollapsibleContent>
        <SidebarMenuSub>
          {group.projects.map((project) => (
            <SidebarMenuSubItem key={project.id}>
              <SidebarMenuSubButton
                render={
                  <Link
                    to="/projects/$projectKey"
                    params={{ projectKey: project.key }}
                  />
                }
                isActive={project.key === activeProject}
              >
                <ProjectDot color={project.color} />
                <span>{project.name}</span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  )
}
