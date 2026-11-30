import { defineConfig } from "orval"

export default defineConfig({
  api: {
    input: { target: "./openapi.json" },
    output: {
      mode: "tags-split",
      target: "src/api/generated",
      schemas: "src/api/generated/model",
      client: "react-query",
      httpClient: "fetch",
      clean: true,
      override: {
        mutator: { path: "src/api/fetcher.ts", name: "apiFetch" },
        // Functions return the response body; errors are thrown as ApiError (see fetcher.ts).
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
  apiZod: {
    input: { target: "./openapi.json" },
    output: {
      mode: "tags-split",
      target: "src/api/generated/zod",
      client: "zod",
      fileExtension: ".zod.ts",
      clean: true,
    },
  },
})
