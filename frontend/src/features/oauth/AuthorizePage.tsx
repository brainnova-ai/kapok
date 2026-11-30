import { CircleAlertIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { useApiErrorMessage } from "@/api/errors"
import type { CheckAuthorizationRequestParams } from "@/api/generated/model"
import {
  useCheckAuthorizationRequest,
  useDecideAuthorization,
} from "@/api/generated/oauth/oauth"
import { useGetMe } from "@/api/generated/users/users"
import { BrandLogo } from "@/components/BrandLogo"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

/** The OAuth parameters Claude sent, as they came in the address (route oauth.authorize). */
export type AuthorizeSearch = Partial<CheckAuthorizationRequestParams>

const REQUIRED = [
  "client_id",
  "redirect_uri",
  "response_type",
  "code_challenge",
  "code_challenge_method",
] as const

function complete(
  search: AuthorizeSearch,
): CheckAuthorizationRequestParams | null {
  if (REQUIRED.some((key) => !search[key])) return null
  return search as CheckAuthorizationRequestParams
}

/** Where Claude (claude.ai, Desktop, Claude Code) sends someone to connect to kapok: they
 *  are signed in already (the root layout asks first), see who asks and what it may do,
 *  and allow or refuse. Either way the browser goes back to Claude (backend oauth/). */
export function AuthorizePage({ search }: { search: AuthorizeSearch }) {
  const { t } = useTranslation()
  const request = complete(search)

  return (
    <main className="bg-background flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <BrandLogo />
          <CardTitle className="text-xl font-semibold tracking-tight">
            {t("oauth.title")}
          </CardTitle>
        </CardHeader>
        {request ? (
          <Decision request={request} />
        ) : (
          <CardContent>
            <Refused message={t("errors.oauth_request_invalid")} />
          </CardContent>
        )}
      </Card>
    </main>
  )
}

function Refused({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

function Decision({ request }: { request: CheckAuthorizationRequestParams }) {
  const { t } = useTranslation()
  const errorMessage = useApiErrorMessage()
  const me = useGetMe()
  const info = useCheckAuthorizationRequest(request, {
    query: { retry: false },
  })
  const decide = useDecideAuthorization()

  async function answer(allow: boolean) {
    const { redirect_to } = await decide.mutateAsync({
      data: { ...request, allow },
    })
    // Back to Claude, which finishes connecting.
    window.location.assign(redirect_to)
  }

  if (info.isPending) {
    return (
      <CardContent className="flex flex-col gap-3">
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-16" />
      </CardContent>
    )
  }
  if (info.isError) {
    return (
      <CardContent>
        <Refused message={errorMessage(info.error)} />
      </CardContent>
    )
  }

  const { client_name, redirect_host } = info.data
  return (
    <>
      <CardContent className="flex flex-col gap-4">
        <CardDescription className="text-foreground text-base">
          {t("oauth.asks", { app: client_name, name: me.data?.name ?? "" })}
        </CardDescription>
        <ul className="text-muted-foreground flex list-disc flex-col gap-1 pl-5 text-sm">
          <li>{t("oauth.mayTime")}</li>
          <li>{t("oauth.mayTasks")}</li>
          <li>{t("oauth.mayReport")}</li>
        </ul>
        <p className="text-muted-foreground text-xs">
          {t("oauth.revoke", { host: redirect_host })}
        </p>
        {decide.isError && <Refused message={errorMessage(decide.error)} />}
      </CardContent>
      <CardFooter className="justify-end gap-2">
        <Button
          variant="outline"
          disabled={decide.isPending}
          onClick={() => void answer(false)}
        >
          {t("oauth.deny")}
        </Button>
        <Button disabled={decide.isPending} onClick={() => void answer(true)}>
          {t("oauth.allow")}
        </Button>
      </CardFooter>
    </>
  )
}
