import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { errorCode, useApiErrorMessage } from "@/api/errors"
import { useListCustomers } from "@/api/generated/customers/customers"
import {
  BudgetPeriod,
  type ProjectColor,
  type ProjectRead,
} from "@/api/generated/model"
import {
  getGetProjectByKeyQueryKey,
  getListProjectsQueryKey,
  useCreateProject,
  useUpdateProject,
} from "@/api/generated/projects/projects"
import { useGetMe } from "@/api/generated/users/users"
import { Hint } from "@/components/Hint"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  ApplyRateDialog,
  type RateTarget,
} from "@/features/rates/ApplyRateDialog"
import { AssigneePicker } from "@/features/tasks/Assignees"
import { formatEuro } from "@/lib/format"
import { ProjectDot, projectColors } from "./color"
import { showNameTaken } from "./nameTaken"
import {
  projectFormDefaults,
  projectFormSchema,
  toProjectPayload,
} from "./projectForm"

interface ProjectFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Edit this project; create a new one when undefined. */
  project?: ProjectRead
  /** Preselects the customer of a new project. */
  customerId?: string
  /** A new template instead of a project (an edited one says so itself). */
  template?: boolean
}

export function ProjectFormDialog({
  open,
  onOpenChange,
  project,
  customerId,
  template = false,
}: ProjectFormDialogProps) {
  const { t } = useTranslation()
  const isTemplate = project?.is_template ?? template
  // A changed rate, after saving: whether it's for time already logged too (admins).
  const [rateTarget, setRateTarget] = useState<RateTarget | null>(null)

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isTemplate
                ? project
                  ? t("templates.form.editTitle")
                  : t("templates.form.createTitle")
                : project
                  ? t("projects.form.editTitle")
                  : t("projects.form.createTitle")}
            </DialogTitle>
          </DialogHeader>
          {/* Keyed so the form starts fresh for each project and each time it opens. */}
          {open && (
            <ProjectForm
              key={project?.id ?? "new"}
              project={project}
              customerId={customerId}
              template={isTemplate}
              onDone={() => onOpenChange(false)}
              onRateChanged={setRateTarget}
            />
          )}
        </DialogContent>
      </Dialog>
      <ApplyRateDialog
        target={rateTarget}
        onClose={() => setRateTarget(null)}
      />
    </>
  )
}

function ProjectForm({
  project,
  customerId,
  template,
  onDone,
  onRateChanged,
}: {
  project?: ProjectRead
  customerId?: string
  template: boolean
  onDone: () => void
  onRateChanged: (target: RateTarget) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const errorMessage = useApiErrorMessage()
  const customers = useListCustomers()
  const me = useGetMe()
  const create = useCreateProject()
  const update = useUpdateProject()

  // Written out so i18next-cli sees every key.
  const colorLabels: Record<ProjectColor, string> = {
    teal: t("projects.colors.teal"),
    orange: t("projects.colors.orange"),
    mint: t("projects.colors.mint"),
    blue: t("projects.colors.blue"),
    berry: t("projects.colors.berry"),
    violet: t("projects.colors.violet"),
  }

  const customerItems = (customers.data ?? []).map((customer) => ({
    value: customer.id,
    label: customer.name,
  }))
  const budgetPeriodItems = [
    {
      value: BudgetPeriod.total,
      label: t("projects.form.budgetPeriods.total"),
    },
    {
      value: BudgetPeriod.monthly,
      label: t("projects.form.budgetPeriods.monthly"),
    },
  ]

  const form = useForm({
    defaultValues: projectFormDefaults(project, customerId, template, me.data),
    validators: { onSubmit: projectFormSchema(t) },
    onSubmit: async ({ value, formApi }) => {
      const payload = toProjectPayload(value)
      try {
        const saved = project
          ? await update.mutateAsync({ projectId: project.id, data: payload })
          : await create.mutateAsync({ data: payload })
        void queryClient.invalidateQueries({
          queryKey: getListProjectsQueryKey(),
        })
        if (project) {
          // The project page reads it by key.
          void queryClient.invalidateQueries({
            queryKey: getGetProjectByKeyQueryKey(project.key),
          })
        }
        toast.success(
          t(project ? "projects.toast.updated" : "projects.toast.created", {
            name: saved.name,
          }),
        )
        onDone()
        const rate = saved.effective_hourly_rate_cents
        if (
          me.data?.role === "admin" &&
          project &&
          !project.is_template &&
          rate != null &&
          rate !== project.effective_hourly_rate_cents
        ) {
          onRateChanged({
            kind: "project",
            id: saved.id,
            name: saved.name,
            rateCents: rate,
          })
        }
      } catch (error) {
        if (errorCode(error) === "project_github_repo_taken") {
          formApi.setFieldMeta("githubRepos", (meta) => ({
            ...meta,
            errorMap: {
              ...meta.errorMap,
              onSubmit: { message: errorMessage(error) },
            },
          }))
        } else if (!showNameTaken(formApi, error, errorMessage(error))) {
          toast.error(errorMessage(error))
        }
      }
    },
  })

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <FieldGroup>
        {!template && (
          <form.Field name="customerId">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor={field.name}>
                    {t("projects.form.customer")}
                  </FieldLabel>
                  <Select
                    items={customerItems}
                    value={field.state.value || null}
                    onValueChange={(value) => field.handleChange(value ?? "")}
                  >
                    <SelectTrigger
                      id={field.name}
                      className="w-full"
                      aria-invalid={isInvalid}
                      onBlur={field.handleBlur}
                    >
                      <SelectValue
                        placeholder={t("projects.form.customerPlaceholder")}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {customerItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
        )}
        <form.Field name="name">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor={field.name}>
                  {t("projects.form.name")}
                </FieldLabel>
                <Input
                  id={field.name}
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("projects.form.namePlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                  autoFocus
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="owners">
          {(field) => (
            <Field>
              <FieldLabel htmlFor={field.name}>
                {t("projects.form.owners")}
              </FieldLabel>
              <AssigneePicker
                id={field.name}
                value={field.state.value}
                onChange={(_ids, users) => field.handleChange(users)}
              />
              <FieldDescription>
                {t("projects.form.ownersDescription")}
              </FieldDescription>
            </Field>
          )}
        </form.Field>
        <form.Field name="color">
          {(field) => (
            <Field>
              <FieldLabel>{t("projects.form.color")}</FieldLabel>
              <ToggleGroup
                variant="outline"
                aria-label={t("projects.form.color")}
                value={field.state.value ? [field.state.value] : []}
                onValueChange={(value) =>
                  field.handleChange(
                    projectColors.find((color) => color === value[0]) ?? null,
                  )
                }
              >
                {projectColors.map((color) => (
                  <Hint key={color} label={colorLabels[color]}>
                    <ToggleGroupItem
                      value={color}
                      aria-label={colorLabels[color]}
                      className="aria-pressed:border-primary aria-pressed:bg-accent size-8"
                    >
                      <ProjectDot color={color} className="size-3.5" />
                    </ToggleGroupItem>
                  </Hint>
                ))}
              </ToggleGroup>
              {!project && (
                <FieldDescription>
                  {t("projects.form.colorDescription")}
                </FieldDescription>
              )}
            </Field>
          )}
        </form.Field>
        <form.Field name="billableDefault">
          {(field) => (
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={field.name}>
                  {t("projects.form.billableDefault")}
                </FieldLabel>
                <FieldDescription>
                  {t("projects.form.billableDefaultDescription")}
                </FieldDescription>
              </FieldContent>
              <Switch
                id={field.name}
                checked={field.state.value}
                onCheckedChange={field.handleChange}
              />
            </Field>
          )}
        </form.Field>
        {!template && (
          <>
            <form.Subscribe selector={(state) => state.values.customerId}>
              {(selectedCustomerId) => {
                const customerRate = customers.data?.find(
                  (customer) => customer.id === selectedCustomerId,
                )?.default_hourly_rate_cents
                return (
                  <form.Field name="rate">
                    {(field) => {
                      const isInvalid =
                        field.state.meta.isTouched && !field.state.meta.isValid
                      return (
                        <Field data-invalid={isInvalid}>
                          <FieldLabel htmlFor={field.name}>
                            {t("projects.form.rate")}
                          </FieldLabel>
                          <Input
                            id={field.name}
                            name={field.name}
                            value={field.state.value}
                            onBlur={field.handleBlur}
                            onChange={(event) =>
                              field.handleChange(event.target.value)
                            }
                            placeholder={t("projects.form.ratePlaceholder")}
                            aria-invalid={isInvalid}
                            inputMode="decimal"
                            autoComplete="off"
                            className="font-mono placeholder:font-sans"
                          />
                          <FieldDescription>
                            {customerRate == null
                              ? t("projects.form.rateDescription")
                              : t("projects.form.rateDescriptionWithDefault", {
                                  amount: formatEuro(customerRate),
                                })}
                          </FieldDescription>
                          {isInvalid && (
                            <FieldError errors={field.state.meta.errors} />
                          )}
                        </Field>
                      )
                    }}
                  </form.Field>
                )
              }}
            </form.Subscribe>
            <form.Field name="budget">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid
                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>
                      {t("projects.form.budget")}
                    </FieldLabel>
                    <Input
                      id={field.name}
                      name={field.name}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) =>
                        field.handleChange(event.target.value)
                      }
                      placeholder={t("projects.form.budgetPlaceholder")}
                      aria-invalid={isInvalid}
                      inputMode="decimal"
                      autoComplete="off"
                      className="font-mono placeholder:font-sans"
                    />
                    <FieldDescription>
                      {t("projects.form.budgetDescription")}
                    </FieldDescription>
                    {isInvalid && (
                      <FieldError errors={field.state.meta.errors} />
                    )}
                  </Field>
                )
              }}
            </form.Field>
            <form.Field name="budgetPeriod">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor={field.name}>
                    {t("projects.form.budgetPeriod")}
                  </FieldLabel>
                  <Select
                    items={budgetPeriodItems}
                    value={field.state.value}
                    onValueChange={(value) => {
                      if (value) field.handleChange(value)
                    }}
                  >
                    <SelectTrigger id={field.name} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {budgetPeriodItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </form.Field>
            <form.Field name="githubRepos">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid
                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>
                      {t("projects.form.githubRepos")}
                    </FieldLabel>
                    <Input
                      id={field.name}
                      name={field.name}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) =>
                        field.handleChange(event.target.value)
                      }
                      placeholder={t("projects.form.githubReposPlaceholder")}
                      aria-invalid={isInvalid}
                      autoComplete="off"
                      spellCheck={false}
                      className="font-mono placeholder:font-sans"
                    />
                    <FieldDescription>
                      {t("projects.form.githubReposDescription")}
                    </FieldDescription>
                    {isInvalid && (
                      <FieldError errors={field.state.meta.errors} />
                    )}
                  </Field>
                )
              }}
            </form.Field>
          </>
        )}
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {project ? t("actions.save") : t("actions.create")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
