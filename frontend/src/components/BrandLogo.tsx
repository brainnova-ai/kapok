import { brand } from "@brand/brand"

import { Sloth } from "@/features/mascot/Sloth"

/** The logo on cards (sign-in, Claude's authorization page): the organization's wordmark
 *  (brand/types.ts), or Fauli and the app's name. */
export function BrandLogo() {
  if (brand.wordmark)
    return (
      <>
        <img
          src={brand.wordmark.onLight}
          alt={brand.name}
          className="mb-4 h-6 w-fit dark:hidden"
        />
        <img
          src={brand.wordmark.onDark}
          alt=""
          className="mb-4 hidden h-6 w-fit dark:block"
        />
      </>
    )
  return (
    <div className="mb-4 flex items-center gap-2">
      <Sloth pose="face" scale={3} decorative />
      <span className="text-heading text-xl leading-none font-semibold tracking-tight">
        {brand.name}
      </span>
    </div>
  )
}
