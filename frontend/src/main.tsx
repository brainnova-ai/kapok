import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import { createRouter, RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

// First, so the language (read when i18n loads) and every other setting find their key.
import "./lib/renameStoredKeysOnLoad"
import { ApiError } from "./api/fetcher"
import { getGetMeQueryKey } from "./api/generated/users/users"
import "./index.css"
import "./i18n"
import { ErrorPage } from "./features/errors/ErrorPage"
import { initAppearance } from "./lib/appearance"
import { reloadOnNewBuild } from "./lib/newBuild"
import { routeTree } from "./routeTree.gen"

initAppearance()
reloadOnNewBuild()

// A session that ran out shows in any request: checking who's signed in again brings up
// the sign-in page (the root layout shows it when that check gets a 401).
function onSignedOut(error: Error, queryKey?: readonly unknown[]) {
  const me = getGetMeQueryKey()
  if (!(error instanceof ApiError) || error.status !== 401) return
  if (queryKey?.[0] === me[0]) return
  void queryClient.invalidateQueries({ queryKey: me })
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => onSignedOut(error, query.queryKey),
  }),
  mutationCache: new MutationCache({ onError: (error) => onSignedOut(error) }),
  defaultOptions: {
    queries: {
      // Client errors (404, 422) won't go away on retry; network and server errors might.
      retry: (failureCount, error) =>
        !(error instanceof ApiError && error.status < 500) && failureCount < 3,
    },
  },
})

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  // A failing page shows what to do instead of an empty window.
  defaultErrorComponent: ErrorPage,
  // Pages scroll inside the app frame, not the window: that's the element to restore and reset.
  scrollRestoration: true,
  scrollToTopSelectors: ["#app-content"],
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

const rootElement = document.getElementById("root")
if (!rootElement) throw new Error("#root element missing in index.html")

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
