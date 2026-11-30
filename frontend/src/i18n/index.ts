import i18n from "i18next"
import { initReactI18next } from "react-i18next"

import deCommon from "./locales/de/common.json"
import enCommon from "./locales/en/common.json"

export const languages = ["de", "en"] as const
export type Language = (typeof languages)[number]
export const defaultLanguage: Language = "de"

// The choice is stored in the user profile (see UserMenu); the browser keeps a copy so the
// first paint is already in the right language. The browser's own language is deliberately
// ignored: German is always the default.
const STORAGE_KEY = "kapok.language"

function isLanguage(value: unknown): value is Language {
  return languages.includes(value as Language)
}

function storedLanguage(): Language {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return isLanguage(value) ? value : defaultLanguage
  } catch {
    return defaultLanguage
  }
}

export function setLanguage(language: Language): Promise<unknown> {
  try {
    localStorage.setItem(STORAGE_KEY, language)
  } catch {
    // Storage may be unavailable (private mode); the choice then lasts for this tab only.
  }
  return i18n.changeLanguage(language)
}

i18n.on("languageChanged", (language) => {
  document.documentElement.lang = language
})

void i18n.use(initReactI18next).init({
  resources: {
    de: { common: deCommon },
    en: { common: enCommon },
  },
  lng: storedLanguage(),
  fallbackLng: defaultLanguage,
  supportedLngs: languages,
  defaultNS: "common",
  ns: ["common"],
  interpolation: { escapeValue: false }, // React already escapes
})

export default i18n
