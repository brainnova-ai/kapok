import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

import { useApiErrorMessage } from "@/api/errors"
import { useListCustomers } from "@/api/generated/customers/customers"
import {
  useCreateProjectFromTemplate,
  useListProjects,
} from "@/api/generated/projects/projects"
import { createProjectFromTemplateBodyNameMax as NAME_MAX } from "@/api/generated/zod/projects/projects.zod"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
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
import { DatePicker } from "@/features/tasks/DatePicker"
import { invalidateTasks } from "@/features/tasks/useTaskMutations"

import { showNameTaken } from "./nameTaken"
import { TemplateSelect } from "./TemplateSelect"

interface FromTemplateValues {
  templateId: string
  customerId: string
  name: string
  /** Empty: the copies have no dates. */
  startDate: string
}

/** A new project with copies of a template's tasks, dates moved to a chosen start. */
export function FromTemplateDialog({
  open,
  onOpenChange,
  templateId,
  customerId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Preselects the template (from the template's own page or row). */
  templateId?: string
  /** Preselects the customer (from the projects page's filter). */
  customerId?: string
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("templates.fromTemplate.title")}</DialogTitle>
          <DialogDescription>
            {t("templates.fromTemplate.description")}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <FromTemplateForm
            templateId={templateId}
            customerId={customerId}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function FromTemplateForm({
  templateId,
  customerId,
  onDone,
}: {
  templateId?: string
  customerId?: string
  onDone: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const errorMessage = useApiErrorMessage()
  const templates = useListProjects({ templates: true })
  const customers = useListCustomers()
  const create = useCreateProjectFromTemplate()

  const customerItems = (customers.data ?? []).map((customer) => ({
    value: customer.id,
    label: customer.name,
  }))
  const templateName = (id: string) =>
    templates.data?.find((template) => template.id === id)?.name ?? ""

  const form = useForm({
    defaultValues: {
      templateId: templateId ?? "",
      customerId: customerId ?? "",
      name: templateId ? templateName(templateId) : "",
      startDate: "",
    } as FromTemplateValues,
    validators: {
      onSubmit: z.object({
        templateId: z.string().min(1, t("templates.fromTemplate.required")),
        customerId: z.string().min(1, t("projects.form.customerRequired")),
        name: z
          .string()
          .trim()
          .min(1, t("projects.form.nameRequired"))
          .max(NAME_MAX, t("projects.form.nameTooLong", { max: NAME_MAX })),
        startDate: z.string(),
      }),
    },
    onSubmit: async ({ value, formApi }) => {
      try {
        const project = await create.mutateAsync({
          data: {
            template_id: value.templateId,
            customer_id: value.customerId,
            name: value.name.trim(),
            start_date: value.startDate || null,
          },
        })
        void invalidateTasks(queryClient)
        toast.success(t("projects.toast.created", { name: project.name }))
        onDone()
        void navigate({
          to: "/projects/$projectKey",
          params: { projectKey: project.key },
        })
      } catch (error) {
        if (!showNameTaken(formApi, error, errorMessage(error))) {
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
        <form.Field name="templateId">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="from-template-template">
                  {t("templates.fromTemplate.template")}
                </FieldLabel>
                <TemplateSelect
                  id="from-template-template"
                  value={field.state.value}
                  invalid={isInvalid}
                  onValueChange={(value) => {
                    const previous = templateName(field.state.value)
                    field.handleChange(value)
                    // Takes the template's name, unless one was typed already.
                    const name = form.getFieldValue("name")
                    if (value && (name === "" || name === previous)) {
                      form.setFieldValue("name", templateName(value))
                    }
                  }}
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="customerId">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="from-template-customer">
                  {t("projects.form.customer")}
                </FieldLabel>
                <Select
                  items={customerItems}
                  value={field.state.value || null}
                  onValueChange={(value) => field.handleChange(value ?? "")}
                >
                  <SelectTrigger
                    id="from-template-customer"
                    className="w-full"
                    aria-invalid={isInvalid}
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
        <form.Field name="name">
          {(field) => {
            const isInvalid =
              field.state.meta.isTouched && !field.state.meta.isValid
            return (
              <Field data-invalid={isInvalid}>
                <FieldLabel htmlFor="from-template-name">
                  {t("projects.form.name")}
                </FieldLabel>
                <Input
                  id="from-template-name"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  placeholder={t("projects.form.namePlaceholder")}
                  aria-invalid={isInvalid}
                  autoComplete="off"
                />
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
        <form.Field name="startDate">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="from-template-start">
                {t("templates.start")}
              </FieldLabel>
              <DatePicker
                id="from-template-start"
                label={t("templates.start")}
                value={field.state.value || null}
                onChange={(value) => field.handleChange(value ?? "")}
              />
              <FieldDescription>
                {t("templates.startDescription")}
              </FieldDescription>
            </Field>
          )}
        </form.Field>
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {t("actions.create")}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
