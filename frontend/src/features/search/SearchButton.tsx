import { SearchIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Kbd, KbdGroup } from "@/components/ui/kbd"

import { searchShortcutKeys, setPaletteOpen } from "./palette"

/** Opens the command palette, for everyone who doesn't know the shortcut yet. */
export function SearchButton() {
  const { t } = useTranslation()
  return (
    <Button
      variant="outline"
      size="sm"
      className="text-muted-foreground w-56 justify-start font-normal max-sm:w-auto"
      onClick={() => setPaletteOpen(true)}
    >
      <SearchIcon data-icon="inline-start" />
      <span className="max-sm:sr-only">{t("search.button")}</span>
      <KbdGroup className="ml-auto max-sm:hidden">
        {searchShortcutKeys(t).map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </KbdGroup>
    </Button>
  )
}
