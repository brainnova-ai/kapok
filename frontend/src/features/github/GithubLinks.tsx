import type { TFunction } from "i18next"
import {
  CircleCheckIcon,
  CircleDotIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  type LucideIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { useListGithubLinks } from "@/api/generated/github/github"
import type { GithubLinkRead, TaskRead } from "@/api/generated/model"
import { Hint } from "@/components/Hint"
import { Badge } from "@/components/ui/badge"
import { formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"

/** The issue the task came from, and the pull requests, branches and commits on GitHub
 *  that name it (backend github/: the organization's webhook links them by the task's
 *  key). Shown only when there are some. */
export function GithubLinks({ task }: { task: TaskRead }) {
  const { t } = useTranslation()
  const links = useListGithubLinks({ task_id: task.id })
  if (!links.data?.length) return null
  return (
    <section className="flex flex-col gap-3" data-feedback="github">
      <h2 className="text-base font-semibold">{t("github.heading")}</h2>
      <ul className="divide-y border-y text-sm">
        {links.data.map((link) => (
          <LinkRow key={link.id} link={link} />
        ))}
      </ul>
    </section>
  )
}

function LinkRow({ link }: { link: GithubLinkRead }) {
  const { t } = useTranslation()
  const Icon = linkIcon(link)
  const state = stateBadge(t, link)
  // "acme/website#7", "acme/website · a1b2c3d", "acme/website"
  const where =
    link.kind === "pull_request" || link.kind === "issue"
      ? `${link.repo}#${link.ref}`
      : link.kind === "commit"
        ? `${link.repo} · ${link.ref.slice(0, 7)}`
        : link.repo
  const meta = [where, link.author, formatDate(link.happened_at)]
    .filter(Boolean)
    .join(" · ")
  return (
    <li className="flex items-start gap-3 px-3 py-2">
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          link.state === "merged"
            ? "text-status-done"
            : link.state === "open"
              ? "text-status-in-progress"
              : "text-muted-foreground",
        )}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <Hint label={link.title} whenCut>
          <a
            href={link.url}
            target="_blank"
            rel="noreferrer"
            className="truncate font-medium hover:underline"
          >
            {link.title}
          </a>
        </Hint>
        <span className="text-muted-foreground truncate font-mono text-xs">
          {meta}
        </span>
      </div>
      {state && (
        <Badge variant="secondary" className={state.className}>
          {state.label}
        </Badge>
      )}
    </li>
  )
}

function linkIcon(link: GithubLinkRead): LucideIcon {
  switch (link.kind) {
    case "branch":
      return GitBranchIcon
    case "commit":
      return GitCommitHorizontalIcon
    case "issue":
      return link.state === "closed" ? CircleCheckIcon : CircleDotIcon
    case "pull_request":
      if (link.state === "merged") return GitMergeIcon
      if (link.state === "closed") return GitPullRequestClosedIcon
      if (link.state === "draft") return GitPullRequestDraftIcon
      return GitPullRequestIcon
  }
}

/** A pull request's state, or that a branch was deleted, as a tinted badge. */
function stateBadge(
  t: TFunction,
  link: GithubLinkRead,
): { label: string; className: string } | null {
  // Every branch calls t() with a literal key, so i18next-cli sees them all.
  switch (link.state) {
    case "open":
      return {
        label: t("github.state.open"),
        className: "bg-status-in-progress-bg text-status-in-progress",
      }
    case "draft":
      return { label: t("github.state.draft"), className: "" }
    case "merged":
      return {
        label: t("github.state.merged"),
        className: "bg-status-done-bg text-status-done",
      }
    case "closed":
      return { label: t("github.state.closed"), className: "" }
    case "deleted":
      return { label: t("github.state.deleted"), className: "" }
    default:
      return null
  }
}
