import { useGetInstance } from "@/api/generated/instance/instance"

export interface Instance {
  /** The Google Workspace domain whose accounts sign in; null when none is set (local
   *  development) and until it's loaded. */
  signInDomain: string | null
  /** The address kapok's emails come from; null when it sends none. */
  mailSender: string | null
  /** Where this installation's source code is; null until it's loaded. */
  sourceUrl: string | null
  /** Whether a jour fixe is split across projects here (`JOUR_FIXE`); false until it's
   *  loaded. */
  jourFixe: boolean
}

/** Settings of this installation that pages show (`GET /api/instance`, no sign-in
 *  needed). They only change with a deploy, so they're loaded once. */
export function useInstance(): Instance {
  const { data } = useGetInstance({
    query: { staleTime: Number.POSITIVE_INFINITY },
  })
  return {
    signInDomain: data?.sign_in_domain ?? null,
    mailSender: data?.mail_sender ?? null,
    sourceUrl: data?.source_url ?? null,
    jourFixe: data?.jour_fixe ?? false,
  }
}
