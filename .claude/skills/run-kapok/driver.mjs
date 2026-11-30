// Drives the running kapok app in headless Chromium (Playwright). Two ways in:
//
//   1. Batch: one command per line on stdin (see COMMANDS below), e.g.
//        bun .claude/skills/run-kapok/driver.mjs --dark <<'EOF'
//        nav /my-work
//        shot my-work
//        EOF
//   2. Module, for flows with loops or checks:
//        import { openPage, api } from "./.claude/skills/run-kapok/driver.mjs"
//
// Needs the backend on :8000 and the frontend dev server running (see SKILL.md).
import { mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright"

export const APP = process.env.APP_URL ?? "http://localhost:5173"
// The backend directly: in development every request runs as the dev user, no login.
export const API = process.env.API_URL ?? "http://localhost:8000/api"
export const SHOTS = process.env.SHOTS_DIR ?? join(tmpdir(), "kapok-shots")

/** Opens the app in a fresh browser. `dark` sets the app's own appearance setting (it
 *  defaults to light and ignores the system scheme unless set to "system"). */
export async function openPage({ dark = false, width = 1440, height = 900 } = {}) {
  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({
    viewport: { width, height },
    locale: "de-DE",
  })
  await context.addInitScript((mode) => {
    localStorage.setItem("kapok.appearance", JSON.stringify({ mode, sidebar: "light" }))
  }, dark ? "dark" : "light")
  const page = await context.newPage()
  const errors = []
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  page.on("pageerror", (error) => errors.push(String(error)))
  return { browser, page, errors, close: () => browser.close() }
}

export async function shot(page, name, selector) {
  mkdirSync(SHOTS, { recursive: true })
  const path = join(SHOTS, `${name}.png`)
  await page.waitForTimeout(300) // let toasts and popovers finish animating
  if (selector) await page.locator(selector).first().screenshot({ path })
  else await page.screenshot({ path })
  return path
}

/** A request to the backend as the dev user; returns the parsed body, throws on errors. */
export async function api(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text}`)
  return text ? JSON.parse(text) : null
}

let unnamedShots = 0

// Selectors are Playwright selectors: `text=Meine Arbeit`, `role=button[name="Status"]`,
// `role=checkbox[name="„SEO-Audit“ auswählen"]`, or CSS (`#assignees`, `thead th`).
const COMMANDS = {
  // Opens a page of the app and waits for its shell (not for data: see `wait`).
  nav: async (page, path) => {
    await page.goto(`${APP}${path}`)
    // The layout nests two <main>s (sidebar inset, page).
    await page.locator("main").first().waitFor({ timeout: 30000 })
  },
  wait: (page, selector) => page.locator(selector).first().waitFor({ timeout: 30000 }),
  // Waits until the element is gone, e.g. a task that left a filtered list.
  gone: (page, selector) =>
    page.locator(selector).first().waitFor({ state: "detached", timeout: 30000 }),
  click: (page, selector) => page.locator(selector).first().click(),
  hover: (page, selector) => page.locator(selector).first().hover(),
  // Types into whatever has the focus (click the field first).
  type: (page, text) => page.keyboard.type(text),
  // A key or shortcut: `t`, `Escape`, `Control+k`. Single-key shortcuts are ignored while a
  // field has the focus, so `blur` first.
  press: (page, key) => page.keyboard.press(key),
  blur: (page) => page.evaluate(() => document.activeElement?.blur()),
  sleep: (page, ms) => page.waitForTimeout(Number(ms)),
  // `shot <name>` for the window, `shot <name> <selector>` for one element.
  // Without a name: shot-1, shot-2, ...
  shot: async (page, args) => {
    const [name, ...selector] = args.split(" ")
    return shot(page, name || `shot-${++unnamedShots}`, selector.join(" ") || undefined)
  },
  // A JavaScript expression in the page; prints its (JSON) value.
  eval: (page, expression) => page.evaluate(expression),
  // `api GET /tasks/by-key/WEB-1`, `api PATCH /users/me {"keyboard_shortcuts": true}`
  api: (_page, args) => {
    const [method, path, ...body] = args.split(" ")
    return api(method, path, body.length ? JSON.parse(body.join(" ")) : undefined)
  },
}

function parseArgs(argv) {
  const options = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dark") options.dark = true
    else if (argv[i] === "--width") options.width = Number(argv[++i])
    else if (argv[i] === "--height") options.height = Number(argv[++i])
    else throw new Error(`Unknown option ${argv[i]} (use --dark, --width N, --height N)`)
  }
  return options
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString("utf8")
}

const USAGE = `Usage: bun .claude/skills/run-kapok/driver.mjs [--dark] [--width N] [--height N] <<'EOF'
nav /my-work
shot my-work
EOF
Commands (one per line on stdin): ${Object.keys(COMMANDS).join(", ")}`

async function main() {
  // Nothing piped in: reading stdin would wait for the terminal without a hint.
  if (process.stdin.isTTY) {
    console.log(USAGE)
    process.exit(1)
  }
  const lines = (await readStdin())
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
  const { page, errors, close } = await openPage(parseArgs(process.argv.slice(2)))
  let failed = false
  try {
    for (const line of lines) {
      const space = line.indexOf(" ")
      const name = space === -1 ? line : line.slice(0, space)
      const args = space === -1 ? "" : line.slice(space + 1)
      const command = COMMANDS[name]
      if (!command) throw new Error(`Unknown command "${name}". Known: ${Object.keys(COMMANDS).join(", ")}`)
      const result = await command(page, args)
      console.log(`> ${line}${result === undefined ? "" : `\n  ${JSON.stringify(result)}`}`)
    }
  } catch (error) {
    failed = true
    console.error(`✗ ${error instanceof Error ? error.message.split("\n")[0] : error}`)
    console.error(`  screenshot of the failure: ${await shot(page, "error").catch(() => "-")}`)
  } finally {
    if (errors.length) console.log(`console errors (${errors.length}):\n  ${errors.join("\n  ")}`)
    await close()
  }
  process.exit(failed ? 1 : 0)
}

if (import.meta.main ?? process.argv[1]?.endsWith("driver.mjs")) await main()
