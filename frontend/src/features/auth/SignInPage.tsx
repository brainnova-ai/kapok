import "@fontsource/google-sans/500.css"

import { CircleAlertIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { useErrorCodeMessage } from "@/api/errors"
import googleG from "@/brand/logos/google-g.svg"
import { BrandLogo } from "@/components/BrandLogo"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { useInstance } from "@/lib/instance"

/** Where Google sends the browser after a sign-in that didn't work (backend auth/). */
const ERROR_PARAM = "sign_in_error"

/** The link that starts signing in with Google and comes back to `location` (without a
 *  previous attempt's error). */
export function signInHref(location: Location): string {
  const search = new URLSearchParams(location.search)
  search.delete(ERROR_PARAM)
  const query = search.toString()
  const next = location.pathname + (query ? `?${query}` : "") + location.hash
  return `/api/auth/login?next=${encodeURIComponent(next)}`
}

/** Shown instead of the app to anyone who isn't signed in. */
export function SignInPage() {
  const { t } = useTranslation()
  const { signInDomain } = useInstance()
  const message = useErrorCodeMessage()
  const error = new URLSearchParams(window.location.search).get(ERROR_PARAM)

  return (
    <main className="bg-background flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <BrandLogo />
          <CardTitle className="text-xl font-semibold tracking-tight">
            {t("auth.title")}
          </CardTitle>
          <CardDescription>
            {signInDomain === null
              ? t("auth.descriptionAnyDomain")
              : t("auth.description", { domain: signInDomain })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {error !== null && (
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertDescription>{message(error)}</AlertDescription>
            </Alert>
          )}
          {/* Google's button as its branding guidelines lay it out (developers.google.com/
              identity/branding-guidelines): the unchanged "G" from their asset bundle, Google
              Sans Medium 14/20, their light and dark colors, 12 px before the "G", 10 px after
              it. A link, not Button: Base UI's would make it role=button. */}
          <a
            href={signInHref(window.location)}
            className="bg-google text-google-foreground border-google-border hover:bg-google-hover focus-visible:ring-ring/50 flex h-10 w-full items-center rounded-[4px] border pr-3 pl-3 font-['Google_Sans'] text-sm leading-5 font-medium transition-colors outline-none focus-visible:ring-3"
          >
            <img src={googleG} alt="" className="mr-2.5 size-5 shrink-0" />
            <span className="flex-1 truncate text-center">
              {t("auth.signIn")}
            </span>
          </a>
        </CardContent>
      </Card>
    </main>
  )
}
