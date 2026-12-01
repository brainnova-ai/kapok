import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useApiErrorMessage } from "@/api/errors"
import type { TimeEntryRead } from "@/api/generated/model"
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
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { DatePicker } from "@/features/tasks/DatePicker"
import { formatDate, toIsoDate } from "@/lib/format"

import { timeEntriesCsv } from "./csv"
import {
  BILLABLE_FILTERS,
  type BillableFilter,
  included,
} from "./customerReport"
import {
  downloadBlob,
  downloadCustomerReport,
  reportFileName,
} from "./exportCustomerReport"

export type ExportFormat = "pdf" | "csv"
export type ExportAudience = "internal" | "customer"

export interface DateRange {
  from: string | null
  to: string | null
}

/** The time an export covers, e.g. the report's filters or one task with its subtasks. */
export interface ExportSource {
  /** The customer the hours report (PDF) is for; null when the time isn't one
   *  customer's, which leaves only CSV. */
  customerName: string | null
  /** One task, e.g. "WEB-12 Relaunch": named in the PDF and the file names. */
  task?: { key: string; title: string }
  /** The days, fixed by the page; left out, the dialog asks (empty means all time). */
  range?: { from: string; to: string }
  /** Loads the finished entries (with the range the dialog asked for). */
  load: (range: DateRange) => Promise<TimeEntryRead[]>
}

/** Exports time as CSV or as the hours report (PDF), for the team (with rates and
 *  amounts) or for the customer (hours only). */
export function ExportDialog({
  source,
  description,
  open,
  onOpenChange,
}: {
  source: ExportSource
  description: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("reports.exportDialog.title")}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open && (
          <ExportForm source={source} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ExportForm({
  source,
  onDone,
}: {
  source: ExportSource
  onDone: () => void
}) {
  const { t } = useTranslation()
  const errorMessage = useApiErrorMessage()
  const pdfPossible = source.customerName !== null
  const [format, setFormat] = useState<ExportFormat>(
    pdfPossible ? "pdf" : "csv",
  )
  const [audience, setAudience] = useState<ExportAudience>("internal")
  const [filter, setFilter] = useState<BillableFilter>("all")
  const [picked, setPicked] = useState<DateRange>({ from: null, to: null })
  const [busy, setBusy] = useState(false)

  const formats: Record<ExportFormat, string> = {
    pdf: t("reports.exportDialog.pdf"),
    csv: t("reports.exportDialog.csv"),
  }
  const audiences: Record<ExportAudience, string> = {
    internal: t("reports.exportDialog.internal"),
    customer: t("reports.exportDialog.customer"),
  }
  const filters: Record<BillableFilter, string> = {
    all: t("reports.exportMenu.all"),
    billable: t("reports.exportMenu.billable"),
    non_billable: t("reports.exportMenu.nonBillable"),
  }

  async function submit() {
    setBusy(true)
    try {
      const asked = source.range ?? picked
      const entries = (await source.load(asked)).filter((entry) =>
        included(entry, filter),
      )
      const range = source.range ?? coveredRange(entries, picked)
      const withAmounts = audience === "internal"
      if (format === "csv") saveCsv(entries, range, withAmounts)
      else await savePdf(entries, range, withAmounts)
      onDone()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  function saveCsv(
    entries: TimeEntryRead[],
    range: { from: string; to: string },
    withAmounts: boolean,
  ) {
    const csv = timeEntriesCsv(
      entries,
      {
        headers: {
          date: t("reports.csv.date"),
          person: t("reports.csv.person"),
          customer: t("reports.csv.customer"),
          project: t("reports.csv.project"),
          task: t("reports.csv.task"),
          title: t("reports.csv.title"),
          note: t("reports.csv.note"),
          hours: t("reports.csv.hours"),
          billable: t("reports.csv.billable"),
          rate: t("reports.csv.rate"),
          amount: t("reports.csv.amount"),
        },
        yes: t("reports.csv.yes"),
        no: t("reports.csv.no"),
      },
      { withAmounts },
    )
    const name = [
      t("reports.csv.fileName"),
      source.task?.key,
      range.from,
      range.to,
    ]
      .filter(Boolean)
      .join("_")
    downloadBlob(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      `${name}.csv`,
    )
  }

  function savePdf(
    entries: TimeEntryRead[],
    range: { from: string; to: string },
    withAmounts: boolean,
  ) {
    const customerName = source.customerName ?? ""
    const period = t("reports.hoursReport.period", {
      from: formatDate(range.from),
      to: formatDate(range.to),
    })
    const task = source.task
    return downloadCustomerReport({
      entries,
      filter,
      customerName,
      scope: task ? `${task.key} ${task.title}` : null,
      withAmounts,
      fileName: reportFileName(
        t("reports.hoursReport.title"),
        task ? `${customerName} ${task.key}` : customerName,
        range,
      ),
      labels: {
        title: t("reports.hoursReport.title"),
        period,
        included: filters[filter],
        createdAt: t("reports.hoursReport.createdAt", {
          date: formatDate(new Date()),
        }),
        date: t("reports.hoursReport.date"),
        person: t("reports.hoursReport.person"),
        note: t("reports.hoursReport.note"),
        hours: t("reports.hoursReport.hours"),
        amount: t("reports.hoursReport.amount"),
        taskTotal: t("reports.hoursReport.taskTotal"),
        projectTotal: (name) => t("reports.hoursReport.projectTotal", { name }),
        totalHours: t("reports.hoursReport.totalHours"),
        billableHours: t("reports.hoursReport.billableHours"),
        netAmount: t("reports.hoursReport.netAmount"),
        notBillable: t("reports.hoursReport.notBillable"),
        noRate: t("reports.hoursReport.noRate"),
        unrated: (hours) => t("reports.hoursReport.unrated", { hours }),
        noTime: t("reports.hoursReport.noTime"),
        page: (page, total) => t("reports.hoursReport.page", { page, total }),
      },
    })
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="export-format">
            {t("reports.exportDialog.format")}
          </FieldLabel>
          <Select
            items={formats}
            value={format}
            onValueChange={(value) => setFormat(value as ExportFormat)}
          >
            <SelectTrigger id="export-format">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pdf" disabled={!pdfPossible}>
                {formats.pdf}
              </SelectItem>
              <SelectItem value="csv">{formats.csv}</SelectItem>
            </SelectContent>
          </Select>
          {!pdfPossible && (
            <FieldDescription>
              {t("reports.exportMenu.pickCustomer")}
            </FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="export-audience">
            {t("reports.exportDialog.audience")}
          </FieldLabel>
          <Select
            items={audiences}
            value={audience}
            onValueChange={(value) => setAudience(value as ExportAudience)}
          >
            <SelectTrigger id="export-audience">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="internal">{audiences.internal}</SelectItem>
              <SelectItem value="customer">{audiences.customer}</SelectItem>
            </SelectContent>
          </Select>
          <FieldDescription>
            {audience === "internal"
              ? t("reports.exportDialog.internalHint")
              : t("reports.exportDialog.customerHint")}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="export-included">
            {t("reports.exportDialog.included")}
          </FieldLabel>
          <Select
            items={filters}
            value={filter}
            onValueChange={(value) => setFilter(value as BillableFilter)}
          >
            <SelectTrigger id="export-included">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BILLABLE_FILTERS.map((value) => (
                <SelectItem key={value} value={value}>
                  {filters[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {!source.range && (
          <Field>
            <FieldLabel>{t("reports.exportDialog.period")}</FieldLabel>
            <div className="flex items-center gap-2">
              <DatePicker
                label={t("reports.filters.from")}
                emptyLabel={t("reports.filters.from")}
                value={picked.from}
                onChange={(from) => setPicked({ ...picked, from })}
              />
              <span className="text-muted-foreground">–</span>
              <DatePicker
                label={t("reports.filters.to")}
                emptyLabel={t("reports.filters.to")}
                value={picked.to}
                onChange={(to) => setPicked({ ...picked, to })}
              />
            </div>
            <FieldDescription>
              {t("reports.exportDialog.periodHint")}
            </FieldDescription>
          </Field>
        )}
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose render={<Button variant="outline" type="button" />}>
          {t("actions.cancel")}
        </DialogClose>
        <Button type="submit" variant="cta" disabled={busy}>
          {/* A PDF takes a moment: the renderer loads first. */}
          {busy && <Spinner data-icon="inline-start" />}
          {busy
            ? t("reports.exportDialog.busy")
            : t("reports.exportDialog.submit")}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** The days an export without a fixed range covers: the picked ones, an open end filled
 *  from the first or last entry (today when there is none). */
export function coveredRange(
  entries: TimeEntryRead[],
  picked: DateRange,
  today = toIsoDate(new Date()),
): { from: string; to: string } {
  const days = entries.map((entry) => entry.work_date).sort()
  const from = picked.from ?? days[0] ?? picked.to ?? today
  const to = picked.to ?? days.at(-1) ?? picked.from ?? today
  return from <= to ? { from, to } : { from: to, to: from }
}
