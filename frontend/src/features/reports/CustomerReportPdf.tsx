// The hours report as a PDF (react-pdf). Loaded only when a report is exported, so the
// renderer stays out of the app's main bundle (see exportCustomerReport.ts).

import { brand } from "@brand/brand"
import inter400 from "@fontsource/inter/files/inter-latin-400-normal.woff?url"
import inter500 from "@fontsource/inter/files/inter-latin-500-normal.woff?url"
import inter600 from "@fontsource/inter/files/inter-latin-600-normal.woff?url"
import {
  Document,
  Font,
  Image,
  Page,
  pdf,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer"

import type { ProjectColor, TimeEntryRead } from "@/api/generated/model"
import { formatDate, formatEuro, formatHundredthsOfHour } from "@/lib/format"

import { billedHundredths, entryAmountCents } from "./csv"
import type {
  CustomerReport,
  ReportProject,
  ReportTask,
} from "./customerReport"

// A PDF can't read the theme's CSS variables: the light theme's values from
// brand/tokens/colors.css (muted and hairline are its color-mix results, precomputed).
const COLORS = {
  heading: "#002432", // --bn-cipher-navy
  text: "#033744", // --bn-system-teal
  muted: "#506e78", // --bn-teal-70
  hairline: "#e4e9eb", // --bn-teal-10
  project: {
    teal: "#017e9a",
    orange: "#e8904e",
    mint: "#51c5ad",
    blue: "#2a4a9f",
    berry: "#b5487a",
    violet: "#8a70d0",
  } satisfies Record<ProjectColor, string>,
}

Font.register({
  family: "Inter",
  fonts: [
    { src: inter400, fontWeight: 400 },
    { src: inter500, fontWeight: 500 },
    { src: inter600, fontWeight: 600 },
  ],
})
// Keep words whole: react-pdf would otherwise hyphenate German words at odd places.
Font.registerHyphenationCallback((word) => [word])

const MM = 72 / 25.4

const styles = StyleSheet.create({
  page: {
    fontFamily: "Inter",
    fontSize: 9,
    color: COLORS.text,
    paddingTop: 15 * MM,
    paddingHorizontal: 15 * MM,
    paddingBottom: 22 * MM, // room for the footer
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    paddingBottom: 12,
    marginBottom: 18,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.hairline,
  },
  title: { fontSize: 16, fontWeight: 600, color: COLORS.heading },
  customer: { fontSize: 11, fontWeight: 500, marginTop: 4 },
  meta: { color: COLORS.muted, marginTop: 3 },
  logo: { height: 16 },
  projectGap: { height: 18 },
  projectHeading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    fontSize: 11,
    fontWeight: 600,
    color: COLORS.heading,
    marginBottom: 6,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  row: {
    flexDirection: "row",
    paddingVertical: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: COLORS.hairline,
  },
  columnHeads: { color: COLORS.muted, fontWeight: 500 },
  taskHeading: { paddingTop: 8, paddingBottom: 3, fontWeight: 500 },
  key: { color: COLORS.muted, fontWeight: 400 },
  date: { width: 62, paddingLeft: 10 },
  person: { width: 82 },
  note: { flex: 1, paddingRight: 8 },
  hours: { width: 48, textAlign: "right" },
  amount: { width: 84, textAlign: "right" },
  muted: { color: COLORS.muted },
  taskTotal: { fontWeight: 500 },
  // A little larger than the task totals (9 pt) and in the heading color.
  projectTotal: {
    fontSize: 9.5,
    fontWeight: 600,
    color: COLORS.heading,
    paddingTop: 6,
    borderBottomWidth: 0,
  },
  totals: {
    marginLeft: "auto",
    width: 220,
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.hairline,
    gap: 3,
  },
  totalLine: { flexDirection: "row", justifyContent: "space-between" },
  strong: { fontWeight: 600 },
  footer: {
    position: "absolute",
    bottom: 10 * MM,
    left: 15 * MM,
    right: 15 * MM,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
    color: COLORS.muted,
  },
})

/** Texts in the user's language, translated by the caller (react-pdf has no i18n). */
export interface ReportLabels {
  title: string
  period: string
  included: string
  createdAt: string
  date: string
  person: string
  note: string
  hours: string
  amount: string
  taskTotal: string
  projectTotal: (project: string) => string
  totalHours: string
  billableHours: string
  netAmount: string
  notBillable: string
  noRate: string
  unrated: (hours: string) => string
  noTime: string
  page: (page: number, total: number) => string
}

export interface ReportDocumentProps {
  report: CustomerReport
  customerName: string
  /** What the report covers within the customer, e.g. "WEB-12 Relaunch" for one task. */
  scope?: string | null
  /** Leaves out the amounts (for the customer, or only non-billable time). */
  withAmounts: boolean
  /** The organization's wordmark as a PNG data URL (react-pdf can't embed SVG files);
   *  null puts the app's name there. */
  logo: string | null
  labels: ReportLabels
}

function CustomerReportDocument({
  report,
  customerName,
  scope = null,
  withAmounts,
  logo,
  labels,
}: ReportDocumentProps) {
  return (
    <Document
      title={`${labels.title} ${customerName}`}
      author={brand.organization ?? undefined}
      creator={brand.name}
    >
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>{labels.title}</Text>
            <Text style={styles.customer}>{customerName}</Text>
            {scope !== null && <Text style={styles.meta}>{scope}</Text>}
            <Text style={styles.meta}>
              {labels.period} · {labels.included}
            </Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            {logo === null ? (
              <Text style={styles.title}>{brand.name}</Text>
            ) : (
              <Image src={logo} style={styles.logo} />
            )}
            <Text style={[styles.meta, { marginTop: 6 }]}>
              {labels.createdAt}
            </Text>
          </View>
        </View>

        {report.projects.length === 0 ? (
          <Text style={styles.muted}>{labels.noTime}</Text>
        ) : (
          report.projects.map((project) => (
            <ProjectSection
              key={project.project.id}
              project={project}
              withAmounts={withAmounts}
              labels={labels}
            />
          ))
        )}

        {report.projects.length > 0 && (
          <View style={styles.totals} wrap={false}>
            <View style={styles.totalLine}>
              <Text>{labels.totalHours}</Text>
              <Text>{formatHundredthsOfHour(report.hundredths)}</Text>
            </View>
            {withAmounts && report.billableHundredths !== report.hundredths && (
              <View style={styles.totalLine}>
                <Text style={styles.muted}>{labels.billableHours}</Text>
                <Text style={styles.muted}>
                  {formatHundredthsOfHour(report.billableHundredths)}
                </Text>
              </View>
            )}
            {withAmounts && (
              <View style={styles.totalLine}>
                <Text style={styles.strong}>{labels.netAmount}</Text>
                <Text style={styles.strong}>
                  {formatEuro(report.amountCents)}
                </Text>
              </View>
            )}
            {withAmounts && report.unratedHundredths > 0 && (
              <Text style={[styles.muted, { fontSize: 8, marginTop: 2 }]}>
                {labels.unrated(
                  formatHundredthsOfHour(report.unratedHundredths),
                )}
              </Text>
            )}
          </View>
        )}

        <View style={styles.footer} fixed>
          <Text>
            {customerName} · {labels.period}
          </Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              labels.page(pageNumber, totalPages)
            }
          />
        </View>
      </Page>
    </Document>
  )
}

function ProjectSection({
  project,
  withAmounts,
  labels,
}: {
  project: ReportProject
  withAmounts: boolean
  labels: ReportLabels
}) {
  return (
    <>
      {/* A project starts only where its headings and first entry fit, so they never
          stay behind alone at the bottom of a page. (react-pdf applies this to an empty
          sibling before the section, not to the section's own first child.) */}
      <View minPresenceAhead={80} />
      <View>
        {/* fixed: repeated on every page the project continues on. */}
        <View fixed>
          <View style={styles.projectHeading}>
            <View
              style={[
                styles.dot,
                { backgroundColor: COLORS.project[project.project.color] },
              ]}
            />
            <Text>{project.project.name}</Text>
          </View>
          <View style={[styles.row, styles.columnHeads]}>
            <Text style={styles.date}>{labels.date}</Text>
            <Text style={styles.person}>{labels.person}</Text>
            <Text style={styles.note}>{labels.note}</Text>
            <Text style={styles.hours}>{labels.hours}</Text>
            {withAmounts && <Text style={styles.amount}>{labels.amount}</Text>}
          </View>
        </View>
        {project.tasks.map((task) => (
          <TaskBlock
            key={task.task.id}
            task={task}
            withAmounts={withAmounts}
            labels={labels}
          />
        ))}
        <View style={[styles.row, styles.projectTotal]} wrap={false}>
          <Text style={{ flex: 1, paddingLeft: 10 }}>
            {labels.projectTotal(project.project.name)}
          </Text>
          <Text style={styles.hours}>
            {formatHundredthsOfHour(project.hundredths)}
          </Text>
          {withAmounts && (
            <Text style={styles.amount}>{formatEuro(project.amountCents)}</Text>
          )}
        </View>
      </View>
      {/* The space after a project, as its own element: react-pdf moves a whole section
          to the next page when only its bottom margin crosses the page edge. */}
      <View style={styles.projectGap} />
    </>
  )
}

/** A task: its name as a heading (subtasks after their parent's), the entries indented
 *  below with muted figures, and a small total row, so only the totals stand out. */
function TaskBlock({
  task,
  withAmounts,
  labels,
}: {
  task: ReportTask
  withAmounts: boolean
  labels: ReportLabels
}) {
  const { key, title, parent } = task.task
  return (
    <>
      {/* Keeps the heading with its first entry (see ProjectSection). */}
      <View minPresenceAhead={40} />
      <View>
        {/* fixed: repeated when the task continues on the next page. */}
        <View style={styles.taskHeading} fixed>
          <Text>
            <Text style={styles.key}>{key} </Text>
            {parent && <Text style={styles.key}>{parent.title} › </Text>}
            {title}
          </Text>
        </View>
        {task.entries.map((entry) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            withAmounts={withAmounts}
            labels={labels}
          />
        ))}
        <View style={[styles.row, styles.taskTotal]} wrap={false}>
          <Text style={{ flex: 1, paddingLeft: 10 }}>{labels.taskTotal}</Text>
          <Text style={styles.hours}>
            {formatHundredthsOfHour(task.hundredths)}
          </Text>
          {withAmounts && (
            <Text style={styles.amount}>{formatEuro(task.amountCents)}</Text>
          )}
        </View>
      </View>
    </>
  )
}

function EntryRow({
  entry,
  withAmounts,
  labels,
}: {
  entry: TimeEntryRead
  withAmounts: boolean
  labels: ReportLabels
}) {
  return (
    <View style={styles.row} wrap={false}>
      <Text style={[styles.date, styles.muted]}>
        {formatDate(entry.work_date)}
      </Text>
      <Text style={styles.person}>{entry.user.name}</Text>
      <Text style={[styles.note, entry.note ? {} : styles.muted]}>
        {entry.note || "–"}
      </Text>
      <Text style={[styles.hours, styles.muted]}>
        {formatHundredthsOfHour(billedHundredths(entry.duration_minutes ?? 0))}
      </Text>
      {withAmounts && (
        <Text style={[styles.amount, styles.muted]}>
          {!entry.billable
            ? labels.notBillable
            : entry.hourly_rate_cents === null
              ? labels.noRate
              : formatEuro(entryAmountCents(entry))}
        </Text>
      )}
    </View>
  )
}

/** Renders the report to a PDF file. */
export async function renderCustomerReport(
  props: ReportDocumentProps,
): Promise<Blob> {
  await Promise.all(
    [400, 500, 600].map(async (fontWeight) => {
      const descriptor = { fontFamily: "Inter", fontWeight }
      await Font.load(descriptor)
      // Inter's colon/ellipsis outlines load the period as a component. Fontkit
      // caches it with no code points, which makes textkit lose a digit before
      // thousands separators (also across exports sharing this font store).
      // Restore its mapping before any text is measured or shaped.
      const period = Font.getFont(descriptor).data?.glyphForCodePoint(0x2e)
      if (period) period.codePoints = [0x2e]
    }),
  )
  return pdf(<CustomerReportDocument {...props} />).toBlob()
}
