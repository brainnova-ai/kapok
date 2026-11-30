import { ExternalLinkIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { buttonVariants } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"

import { setImagePreview, useImagePreview } from "./imagePreviewStore"

/** An image from a chat, description or notes, shown large over the page: a click on it,
 *  next to it or Escape closes it. */
export function ImagePreview() {
  const { t } = useTranslation()
  const image = useImagePreview()

  return (
    <Dialog
      open={image !== null}
      onOpenChange={(open) => {
        if (!open) setImagePreview(null)
      }}
    >
      {/* As large as the image, up to the whole screen but a margin. Centered by its
          margins rather than moved left by half: a fitted width would otherwise only get
          the right half of the screen. */}
      <DialogContent className="right-0 left-0 mx-auto w-fit translate-x-0 gap-2 p-2 sm:max-w-[calc(100vw-2rem)]">
        <DialogTitle className="sr-only">
          {image?.alt || t("images.preview")}
        </DialogTitle>
        {image && (
          <>
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape and the close button close it too. */}
            <img
              src={image.src}
              alt={image.alt}
              className="max-h-[calc(100dvh-6rem)] max-w-full cursor-zoom-out rounded-md object-contain"
              onClick={() => setImagePreview(null)}
            />
            <a
              href={image.src}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({
                variant: "ghost",
                size: "sm",
                className: "justify-self-start",
              })}
            >
              <ExternalLinkIcon data-icon="inline-start" />
              {t("images.openInTab")}
            </a>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
