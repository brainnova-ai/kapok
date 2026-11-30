import type { TFunction } from "i18next"
import { z } from "zod"

import {
  BudgetPeriod,
  type ProjectColor,
  type ProjectCreate,
  type ProjectRead,
  type UserRef,
} from "@/api/generated/model"
import {
  createProjectBodyBudgetMinutesOneMax as BUDGET_MAX_MINUTES,
  createProjectBodyGithubReposItemRegExp as GITHUB_REPO_PATTERN,
  createProjectBodyGithubReposMax as GITHUB_REPOS_MAX,
  createProjectBodyNameMax as NAME_MAX,
  createProjectBodyHourlyRateCentsOneMax as RATE_MAX_CENTS,
} from "@/api/generated/zod/projects/projects.zod"
import {
  formatEuro,
  formatEuroInput,
  formatHoursInput,
  parseEuro,
  parseHours,
} from "@/lib/format"

import { projectColors } from "./color"

/** What the form edits: rate and budget are German text ("95,50", "12,5") until submitted. */
export interface ProjectFormValues {
  /** A template: no customer, rate or budget. */
  isTemplate: boolean
  customerId: string
  name: string
  /** Empty for a new project: the backend then picks a color few projects have. */
  color: ProjectColor | null
  billableDefault: boolean
  rate: string
  budget: string
  budgetPeriod: BudgetPeriod
  owners: UserRef[]
  /** GitHub repositories ("owner/name") whose new issues become tasks, as typed:
   *  separated by commas, spaces or lines. */
  githubRepos: string
}

/** The repositories typed into the field, once each. */
export function parseGithubRepos(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((repo) =>
          repo
            .trim()
            .replace(/^https:\/\/github\.com\//i, "")
            .replace(/\.git$|\/$/, "")
            .toLowerCase(),
        )
        .filter(Boolean),
    ),
  ]
}

export function projectFormDefaults(
  project?: ProjectRead,
  customerId?: string,
  template = false,
  /** A new project starts with them as its owner. */
  me?: UserRef,
): ProjectFormValues {
  const isTemplate = project?.is_template ?? template
  return {
    isTemplate,
    customerId: isTemplate ? "" : (project?.customer?.id ?? customerId ?? ""),
    name: project?.name ?? "",
    color: project?.color ?? null,
    billableDefault: project?.billable_default ?? true,
    rate: formatEuroInput(project?.hourly_rate_cents),
    budget: formatHoursInput(project?.budget_minutes),
    budgetPeriod: project?.budget_period ?? BudgetPeriod.total,
    owners: project?.owners ?? (me ? [me] : []),
    githubRepos: (project?.github_repos ?? []).join(", "),
  }
}

/** Form validation with the backend's limits (from the generated schema) and translated messages. */
export function projectFormSchema(t: TFunction) {
  return z
    .object({
      isTemplate: z.boolean(),
      customerId: z.string(),
      name: z
        .string()
        .trim()
        .min(1, t("projects.form.nameRequired"))
        .max(NAME_MAX, t("projects.form.nameTooLong", { max: NAME_MAX })),
      color: z.enum(projectColors).nullable(),
      billableDefault: z.boolean(),
      rate: z
        .string()
        .refine(
          (value) => !Number.isNaN(parseEuro(value)),
          t("projects.form.rateInvalid"),
        )
        .refine(
          (value) => {
            const cents = parseEuro(value)
            return (
              cents === null ||
              Number.isNaN(cents) ||
              (cents >= 0 && cents <= RATE_MAX_CENTS)
            )
          },
          t("projects.form.rateOutOfRange", {
            max: formatEuro(RATE_MAX_CENTS),
          }),
        ),
      budget: z
        .string()
        .refine(
          (value) => !Number.isNaN(parseHours(value)),
          t("projects.form.budgetInvalid"),
        )
        .refine(
          (value) => (parseHours(value) ?? 0) <= BUDGET_MAX_MINUTES,
          t("projects.form.budgetTooLarge", {
            max: formatHoursInput(BUDGET_MAX_MINUTES),
          }),
        ),
      budgetPeriod: z.enum(BudgetPeriod),
      githubRepos: z.string().refine((value) => {
        const repos = parseGithubRepos(value)
        return (
          repos.length <= GITHUB_REPOS_MAX &&
          repos.every((repo) => GITHUB_REPO_PATTERN.test(repo))
        )
      }, t("projects.form.githubReposInvalid")),
      owners: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          avatar_url: z.string().nullable(),
        }),
      ),
    })
    .refine((values) => values.isTemplate || values.customerId !== "", {
      path: ["customerId"],
      message: t("projects.form.customerRequired"),
    }) satisfies z.ZodType<ProjectFormValues>
}

export function toProjectPayload(values: ProjectFormValues): ProjectCreate {
  if (values.isTemplate) {
    return {
      is_template: true,
      name: values.name.trim(),
      color: values.color,
      billable_default: values.billableDefault,
      owner_ids: values.owners.map((owner) => owner.id),
    }
  }
  return {
    customer_id: values.customerId,
    name: values.name.trim(),
    color: values.color,
    billable_default: values.billableDefault,
    hourly_rate_cents: parseEuro(values.rate),
    budget_minutes: parseHours(values.budget),
    budget_period: values.budgetPeriod,
    owner_ids: values.owners.map((owner) => owner.id),
    github_repos: parseGithubRepos(values.githubRepos),
  }
}
