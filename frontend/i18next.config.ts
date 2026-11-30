import { defineConfig } from "i18next-cli"

export default defineConfig({
  locales: ["de", "en"],
  extract: {
    input: ["src/**/*.{ts,tsx}"],
    ignore: [
      "src/**/*.test.{ts,tsx}",
      "src/routeTree.gen.ts",
      "src/components/ui/**", // shadcn components take text via props
      "src/features/dev/**", // dev-only pages are not translated
    ],
    output: "src/i18n/locales/{{language}}/{{namespace}}.json",
    primaryLanguage: "de",
    defaultNS: "common",
    removeUnusedKeys: true,
    sort: true,
    indentation: 2,
  },
  types: {
    input: ["src/i18n/locales/de/*.json"],
    output: "src/i18n/i18next.d.ts",
    resourcesFile: "src/i18n/resources.d.ts",
  },
  lint: {
    ignoredTags: ["code", "kbd"],
    // Off: it doesn't see spread values (`t("…", { ...values, month })`) and reports
    // them as missing.
    checkInterpolationParams: false,
  },
})
