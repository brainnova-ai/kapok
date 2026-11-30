import { MessageSquarePlusIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { Hint } from "@/components/Hint"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import { FeedbackDialog } from "./FeedbackDialog"
import { captureFeedback } from "./screenshot"
import {
  currentPage,
  describeArea,
  type FeedbackTarget,
  feedbackArea,
} from "./target"

// Marks the mode's own controls: clicks there aren't picks.
const MODE_UI = "[data-feedback-ui]"
// The mode bar's top, normally and when it makes way for the top bar below it (h-12).
const BAR_TOP = 12
const BAR_TOP_AWAY = 60
// Room kept around the bar before it makes way, so the pointer can reach it.
const BAR_MARGIN = 8
// Below this, the area's name goes inside its outline (above it would be off screen).
const LABEL_HEIGHT = 24

interface Highlight {
  rect: DOMRect
  label: string
}

/** Whether the mode bar should sit lower: when the pointer is at the bar's height beside
 *  it (so the top bar can be looked at and picked), until it moves well below the bar. */
function barAway(away: boolean, bar: DOMRect, x: number, y: number): boolean {
  const besideBar =
    x < bar.left - BAR_MARGIN * 3 || x > bar.right + BAR_MARGIN * 3
  if (y < BAR_TOP + bar.height + BAR_MARGIN && besideBar) return true
  if (y > BAR_TOP_AWAY + bar.height + BAR_MARGIN) return false
  return away
}

/** The page's own content (without the sidebar and top bar). */
function pageContent(): Element {
  return document.getElementById("app-content") ?? document.documentElement
}

/** "Feedback" in the top bar: pick the area of the page the feedback is about (the one
 *  under the pointer is outlined), or give general feedback, then write it. It becomes a
 *  task in the project "kapok Feedback". */
export function FeedbackButton() {
  const { t } = useTranslation()
  const [picking, setPicking] = useState(false)
  const [highlight, setHighlight] = useState<Highlight | null>(null)
  const [away, setAway] = useState(false)
  const [target, setTarget] = useState<FeedbackTarget | null>(null)
  const bar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!picking) return
    document.body.dataset.feedbackPicking = ""

    const outsideModeUi = (event: Event) =>
      !(event.target instanceof Element && event.target.closest(MODE_UI))

    function onMove(event: MouseEvent) {
      if (!outsideModeUi(event)) return setHighlight(null)
      const barRect = bar.current?.getBoundingClientRect()
      if (barRect) {
        setAway((was) => barAway(was, barRect, event.clientX, event.clientY))
      }
      // Outside any named area, the feedback is on the page: outline its content.
      const area = feedbackArea(event.target as Element)
      const outlined = area ?? pageContent()
      setHighlight({
        rect: outlined.getBoundingClientRect(),
        label: area
          ? (describeArea(t, area).label ?? t("feedback.area"))
          : t("feedback.page.wholePage"),
      })
    }
    // Pointer and mouse down open menus and popovers in this app: swallow them too, so
    // picking an area doesn't also use it.
    function swallow(event: Event) {
      if (!outsideModeUi(event)) return
      event.preventDefault()
      event.stopPropagation()
    }
    function onClick(event: MouseEvent) {
      if (!outsideModeUi(event)) return
      swallow(event)
      const area = feedbackArea(event.target as Element)
      setTarget({
        ...describeArea(t, area),
        ...currentPage(),
        screenshot: captureFeedback(area),
      })
      setPicking(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation()
        setPicking(false)
      }
    }

    document.addEventListener("mousemove", onMove)
    document.addEventListener("pointerdown", swallow, true)
    document.addEventListener("mousedown", swallow, true)
    document.addEventListener("click", onClick, true)
    document.addEventListener("keydown", onKey, true)
    return () => {
      delete document.body.dataset.feedbackPicking
      document.removeEventListener("mousemove", onMove)
      document.removeEventListener("pointerdown", swallow, true)
      document.removeEventListener("mousedown", swallow, true)
      document.removeEventListener("click", onClick, true)
      document.removeEventListener("keydown", onKey, true)
      setHighlight(null)
      setAway(false)
    }
  }, [picking, t])

  const label = t("feedback.give")
  return (
    <>
      <Hint label={label}>
        <Button
          variant="ghost"
          size="sm"
          aria-label={label}
          aria-pressed={picking}
          data-feedback-ui
          onClick={() => setPicking((on) => !on)}
        >
          <MessageSquarePlusIcon />
          <span className="hidden lg:inline">{t("feedback.button")}</span>
        </Button>
      </Hint>

      {picking &&
        createPortal(
          <>
            <div
              ref={bar}
              data-feedback-ui
              role="status"
              className="bg-primary text-primary-foreground fixed left-1/2 z-[60] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-full py-1 pr-1 pl-3 text-xs shadow-lg transition-[top] duration-150"
              style={{ top: away ? BAR_TOP_AWAY : BAR_TOP }}
            >
              <span>{t("feedback.pickHint")}</span>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  setPicking(false)
                  setTarget({
                    key: null,
                    label: null,
                    ...currentPage(),
                    screenshot: captureFeedback(null),
                  })
                }}
              >
                {t("feedback.general")}
              </Button>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => setPicking(false)}
              >
                {t("actions.cancel")}
              </Button>
            </div>
            {highlight && (
              <div
                aria-hidden
                className="border-primary bg-primary/5 pointer-events-none fixed z-[55] rounded-md border-2 transition-all duration-75"
                style={{
                  top: highlight.rect.top,
                  left: highlight.rect.left,
                  width: highlight.rect.width,
                  height: highlight.rect.height,
                }}
              >
                <span
                  className={cn(
                    "bg-primary text-primary-foreground absolute left-0 max-w-full truncate px-2 py-0.5 text-xs font-medium",
                    highlight.rect.top < LABEL_HEIGHT
                      ? "top-0 rounded-br-md"
                      : "-top-6 rounded-t-md",
                  )}
                >
                  {highlight.label}
                </span>
              </div>
            )}
          </>,
          document.body,
        )}

      <FeedbackDialog target={target} onClose={() => setTarget(null)} />
    </>
  )
}
