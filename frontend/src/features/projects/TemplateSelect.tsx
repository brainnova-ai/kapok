import { useTranslation } from "react-i18next"

import { useListProjects } from "@/api/generated/projects/projects"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

import { ProjectDot } from "./color"

/** Picks a template; archived ones aren't offered, since they can't be used. */
export function TemplateSelect({
  id,
  value,
  onValueChange,
  invalid,
}: {
  id: string
  /** The template's id; empty for none. */
  value: string
  onValueChange: (value: string) => void
  invalid?: boolean
}) {
  const { t } = useTranslation()
  const templates = useListProjects({ templates: true })
  const items = (templates.data ?? []).map((template) => ({
    value: template.id,
    label: template.name,
    color: template.color,
  }))

  return (
    <Select
      items={items}
      value={value || null}
      onValueChange={(next) => onValueChange(next ?? "")}
    >
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid}>
        <SelectValue
          placeholder={t("templates.fromTemplate.templatePlaceholder")}
        />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            <ProjectDot color={item.color} />
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
