import { Link } from "@tanstack/react-router"
import { CalendarClockIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"

import { shortDate, useTasksAtRisk } from "./forecast"

/** The Datenstand line's last part: how many open tasks the forecast doesn't see done by
 *  their due date ("· 2 voraussichtlich zu spät"), opening the list of them. Nothing
 *  while the forecast loads. */
export function AtRiskCount() {
  const { t } = useTranslation()
  const atRisk = useTasksAtRisk()
  if (!atRisk) return null
  const text = t("forecast.atRiskCount", { count: atRisk.tasks.length })
  return (
    <span>
      {" · "}
      {atRisk.tasks.length === 0 ? (
        text
      ) : (
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant="link"
                size="xs"
                className="text-foreground h-auto p-0 align-baseline text-xs font-normal"
              />
            }
          >
            <CalendarClockIcon aria-hidden className="text-cta-hover" />
            {text}
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80">
            <PopoverHeader>
              <PopoverTitle>{t("forecast.atRiskList")}</PopoverTitle>
            </PopoverHeader>
            <ul className="-mx-1 flex max-h-80 flex-col gap-2 overflow-y-auto px-1">
              {atRisk.tasks.map((item) => (
                <li key={item.task.id} className="flex min-w-0 flex-col">
                  <Link
                    to="/tasks/$taskKey"
                    params={{ taskKey: item.task.key }}
                    className="flex min-w-0 gap-1.5 hover:underline"
                  >
                    <span className="text-muted-foreground shrink-0 font-mono text-xs leading-5">
                      {item.task.key}
                    </span>
                    <span className="truncate">{item.task.title}</span>
                  </Link>
                  <span className="text-muted-foreground font-mono text-xs">
                    {item.finishes_on === null
                      ? t("forecast.atRiskLineLater", {
                          due: shortDate(item.due_date),
                          until: shortDate(atRisk.until),
                        })
                      : t("forecast.atRiskLine", {
                          due: shortDate(item.due_date),
                          finish: shortDate(item.finishes_on),
                        })}
                  </span>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}
    </span>
  )
}
