import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { AuthorizePage } from "@/features/oauth/AuthorizePage"

const param = z.string().optional().catch(undefined)

/** Where Claude sends someone to connect to kapok (backend oauth/, its
 *  authorization_endpoint). The parameters go to the backend unchanged. */
export const Route = createFileRoute("/oauth/authorize")({
  validateSearch: z.object({
    client_id: param,
    redirect_uri: param,
    response_type: param,
    code_challenge: param,
    code_challenge_method: param,
    state: param,
    scope: param,
    resource: param,
  }),
  component: function Authorize() {
    return <AuthorizePage search={Route.useSearch()} />
  },
})
