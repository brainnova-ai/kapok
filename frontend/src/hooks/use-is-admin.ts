import { useGetMe } from "@/api/generated/users/users"

/** Whether the signed-in user is an admin. `isAdmin` is false while `me` loads or after
 *  it failed, so pages that must tell those apart from "not an admin" check `me`'s
 *  state too. */
export function useIsAdmin() {
  const me = useGetMe()
  return { isAdmin: me.data?.role === "admin", me }
}
