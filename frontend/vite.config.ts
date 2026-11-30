import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { loadEnv } from "vite"
import { defineConfig } from "vitest/config"

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url))

/** The brand folder (src/brand/types.ts): kapok's own, or `brands/<BRAND>/` when the
 *  BRAND variable names one (the environment, or frontend/.env.local in development). */
function brandFolders(name: string | undefined) {
  if (!name) return { brand: path("./src/brand"), publicDir: path("./public") }
  const brand = path(`./brands/${name}`)
  if (!existsSync(`${brand}/brand.ts`))
    throw new Error(`BRAND=${name}, but there is no brands/${name}/brand.ts`)
  return { brand, publicDir: `${brand}/public` }
}

export default defineConfig(({ mode }) => {
  const { brand, publicDir } = brandFolders(
    process.env.BRAND ?? loadEnv(mode, path("."), "").BRAND,
  )
  const { name } = JSON.parse(readFileSync(`${brand}/brand.json`, "utf8")) as {
    name: string
  }
  return {
    plugins: [
      // Must come before react(): generates src/routeTree.gen.ts from src/routes/.
      tanstackRouter({ target: "react", autoCodeSplitting: true }),
      react(),
      tailwindcss(),
      {
        name: "brand-name",
        // The browser tab's title before the app has loaded.
        transformIndexHtml: (html: string) =>
          html.replace("%BRAND_NAME%", name),
      },
    ],
    publicDir,
    resolve: {
      alias: { "@": path("./src"), "@brand": brand },
    },
    server: {
      // Same origin as production: the browser talks to /api, Vite forwards to FastAPI.
      // Keeps the Host header (the string shorthand would rewrite it to :8000), so the
      // backend's same-origin check for changes sees the host the browser sent.
      proxy: {
        "/api": { target: "http://localhost:8000", changeOrigin: false },
        // Where Claude finds out how to sign in (backend oauth/).
        "/.well-known": {
          target: "http://localhost:8000",
          changeOrigin: false,
        },
      },
    },
    test: {
      environment: "happy-dom",
      setupFiles: ["./src/test/setup.ts"],
    },
  }
})
