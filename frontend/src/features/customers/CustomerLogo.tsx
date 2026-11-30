import { useState } from "react"

import { cn } from "@/lib/utils"

/** A customer's logo next to their name (backend customers/: the website's icon or an
 *  uploaded image). Nothing when there's none, or when it can't be loaded. */
export function CustomerLogo({
  customer,
  className,
}: {
  customer: { logo_url?: string | null }
  className?: string
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const url = customer.logo_url
  if (!url || failed === url) return null
  return (
    <img
      src={url}
      alt=""
      aria-hidden
      loading="lazy"
      onError={() => setFailed(url)}
      className={cn("size-4 shrink-0 rounded-sm object-contain", className)}
    />
  )
}
