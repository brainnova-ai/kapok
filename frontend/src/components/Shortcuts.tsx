import { useTranslation } from "react-i18next"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { openPalette, searchShortcutKeys } from "@/features/search/palette"
import {
  focusTaskRow,
  setShortcutsOverviewOpen,
  useShortcutListener,
  useShortcuts,
  useShortcutsEnabled,
  useShortcutsOverviewOpen,
} from "@/lib/shortcuts"

/** The single-key shortcuts that work everywhere (when turned on), and the "?" overview.
 *  Pages add their own keys with useShortcuts. Mounted once in the app's layout. */
export function AppShortcuts() {
  useShortcutListener()
  useShortcuts(
    {
      c: () => openPalette({ kind: "newTask" }),
      t: () => openPalette({ kind: "timer" }),
      l: () => openPalette({ kind: "log" }),
      j: () => focusTaskRow(1),
      k: () => focusTaskRow(-1),
      "?": () => setShortcutsOverviewOpen(true),
    },
    { global: true },
  )
  return <ShortcutsOverview />
}

function ShortcutsOverview() {
  const { t } = useTranslation()
  const open = useShortcutsOverviewOpen()
  const enabled = useShortcutsEnabled()

  const groups: {
    title: string
    items: { keys: string[]; label: string }[]
  }[] = [
    {
      title: t("shortcuts.groups.everywhere"),
      items: [
        { keys: ["c"], label: t("shortcuts.items.newTask") },
        { keys: ["t"], label: t("shortcuts.items.timer") },
        { keys: ["l"], label: t("shortcuts.items.log") },
        { keys: ["?"], label: t("shortcuts.items.overview") },
        { keys: searchShortcutKeys(t), label: t("shortcuts.items.search") },
      ],
    },
    {
      title: t("shortcuts.groups.taskPage"),
      items: [
        { keys: ["s"], label: t("shortcuts.items.status") },
        { keys: ["a"], label: t("shortcuts.items.assignees") },
        { keys: ["d"], label: t("shortcuts.items.dueDate") },
        { keys: ["e"], label: t("shortcuts.items.description") },
        { keys: ["t"], label: t("shortcuts.items.taskTimer") },
      ],
    },
    {
      title: t("shortcuts.groups.lists"),
      items: [
        { keys: ["j", "k"], label: t("shortcuts.items.move") },
        { keys: ["x"], label: t("shortcuts.items.select") },
        { keys: [t("shortcuts.keys.enter")], label: t("shortcuts.items.open") },
        {
          keys: [t("shortcuts.keys.esc")],
          label: t("shortcuts.items.clearSelection"),
        },
      ],
    },
  ]

  return (
    <Dialog open={open} onOpenChange={setShortcutsOverviewOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("shortcuts.title")}</DialogTitle>
          <DialogDescription>
            {enabled ? t("shortcuts.on") : t("shortcuts.off")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 sm:grid-cols-2">
          {groups.map((group) => (
            <section key={group.title} className="flex flex-col gap-1.5">
              <h3 className="text-muted-foreground text-xs font-medium">
                {group.title}
              </h3>
              <dl className="flex flex-col gap-1 text-sm">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-3"
                  >
                    <dt>{item.label}</dt>
                    <dd>
                      <KbdGroup>
                        {item.keys.map((key) => (
                          <Kbd key={key}>{key}</Kbd>
                        ))}
                      </KbdGroup>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
