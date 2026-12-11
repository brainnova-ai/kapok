import { useQueryClient } from "@tanstack/react-query"
import { GitForkIcon, PlusIcon, XIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { ProjectRead } from "@/api/generated/model"
import {
  getGetProjectByKeyQueryKey,
  getListProjectsQueryKey,
  useUpdateProject,
} from "@/api/generated/projects/projects"
import {
  createProjectBodyGithubReposItemRegExp as GITHUB_REPO_PATTERN,
  createProjectBodyGithubReposMax as GITHUB_REPOS_MAX,
} from "@/api/generated/zod/projects/projects.zod"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import { Field, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { parseGithubRepos } from "@/features/projects/projectForm"

/** The GitHub repositories whose new issues become tasks of the project (backend
 *  github/issues.py), on the project's list tab below the reservations: shown, added and
 *  removed in place. The same as "GitHub-Repos" in the project dialog. Templates have
 *  none; an archived project shows its own but takes no new ones. */
export function ProjectGithubRepos({ project }: { project: ProjectRead }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const update = useUpdateProject()
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  if (project.is_template) return null
  const editable = project.archived_at === null

  /** Saves the repositories; the error's text if it failed. */
  async function save(repos: string[]): Promise<string | null> {
    try {
      await update.mutateAsync({
        projectId: project.id,
        data: { github_repos: repos },
      })
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: getListProjectsQueryKey() }),
        queryClient.invalidateQueries({
          queryKey: getGetProjectByKeyQueryKey(project.key),
        }),
      ])
      return null
    } catch (failure) {
      return errorMessage(failure)
    }
  }

  async function add() {
    const typed = parseGithubRepos(text)
    const repos = [...new Set([...project.github_repos, ...typed])]
    if (
      typed.length === 0 ||
      repos.length > GITHUB_REPOS_MAX ||
      !typed.every((repo) => GITHUB_REPO_PATTERN.test(repo))
    ) {
      setError(t("projects.form.githubReposInvalid"))
      return
    }
    const failed = await save(repos)
    if (failed) {
      setError(failed)
      return
    }
    setText("")
    setError(null)
    setAdding(false)
  }

  async function remove(repo: string) {
    const failed = await save(
      project.github_repos.filter((item) => item !== repo),
    )
    if (failed) toast.error(failed)
  }

  function cancel() {
    setAdding(false)
    setText("")
    setError(null)
  }

  return (
    <section className="flex flex-col gap-3" data-feedback="github-repos">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">{t("github.repos.title")}</h2>
          <p className="text-muted-foreground text-sm">
            {t("github.repos.description", { key: project.key })}
          </p>
        </div>
        {editable && !adding && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <PlusIcon data-icon="inline-start" />
            {t("github.repos.add")}
          </Button>
        )}
      </div>
      {adding && (
        <form
          className="flex items-start gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void add()
          }}
        >
          <Field data-invalid={error !== null} className="flex-1">
            <Input
              aria-label={t("github.repos.input")}
              value={text}
              onChange={(event) => {
                setText(event.target.value)
                setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") cancel()
              }}
              placeholder={t("projects.form.githubReposPlaceholder")}
              aria-invalid={error !== null}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              className="h-8 font-mono placeholder:font-sans"
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <Button type="submit" size="sm" disabled={update.isPending}>
            {t("github.repos.connect")}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={cancel}>
            {t("actions.cancel")}
          </Button>
        </form>
      )}
      {project.github_repos.length > 0 && (
        <ul className="divide-y border-y text-sm">
          {project.github_repos.map((repo) => (
            <li key={repo} className="flex items-center gap-3 px-3 py-2">
              <GitForkIcon
                aria-hidden
                className="text-muted-foreground size-4 shrink-0"
              />
              <a
                href={`https://github.com/${repo}`}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex-1 truncate font-mono hover:underline"
              >
                {repo}
              </a>
              {editable && (
                <Hint label={t("github.repos.remove", { repo })}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("github.repos.remove", { repo })}
                    disabled={update.isPending}
                    onClick={() => void remove(repo)}
                  >
                    <XIcon />
                  </Button>
                </Hint>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
