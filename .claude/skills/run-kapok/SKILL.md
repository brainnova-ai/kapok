---
name: run-kapok
description: Start, run and drive the kapok app (FastAPI backend + React frontend) and take screenshots of its UI. Use when asked to run or start the app, click through it, check a UI change in the browser, test a flow end to end, take a screenshot (light or dark mode, any window width), or poke the API as the dev user.
---

Start the app with `bun run dev`, then drive it in headless Chromium with
`.claude/skills/run-kapok/driver.mjs` (Playwright): pipe it one command per line,
or import its helpers for longer flows. All paths are relative to the repo root.

Verified on Windows 11 with Git Bash (Docker Desktop for Postgres). Not tried on Linux
or macOS.

## Prerequisites

Docker, [uv](https://docs.astral.sh/uv/) and [Bun](https://bun.sh). In Git Bash, Bun's
installer doesn't put it on the PATH:

```bash
export PATH="$HOME/.bun/bin:$PATH"
```

## Setup

Once per clone (env files with a random DB password, dependencies, Postgres, migrations,
the dev user and three fake teammates, git hooks; safe to rerun), plus the headless
browser for the driver:

```bash
bun run setup
bunx playwright install chromium
```

## Run (agent path)

Start backend (:8000) and frontend (:5173) in the background and wait for both:

```bash
bun run dev > "$TEMP/kapok-dev.log" 2>&1 &
devlog() { sed 's/\x1b\[[0-9;]*m//g' "$TEMP/kapok-dev.log"; }
for i in $(seq 1 90); do devlog | grep -q 'Local:' && curl -sf -o /dev/null http://localhost:8000/api/docs && break; sleep 1; done
devlog | grep 'Local:'
```

Vite takes ~20 s the first time. Its log is colored mid-word (`Local:`, the port), hence
the `sed`. If it reports another port than 5173, pass it to the driver as
`APP_URL=http://localhost:<port>`.

Drive it: one command per line on stdin. Screenshots land in `$TEMP/kapok-shots/`
(the driver prints each path); open them and look.

```bash
bun .claude/skills/run-kapok/driver.mjs --dark --width 1280 <<'EOF'
nav /projects/WEB
wait text=SEO-Audit
press Control+k
type SEO
wait role=option[name=/SEO-Audit/]
shot search
click role=option[name=/SEO-Audit/]
wait role=heading[name="Beschreibung"]
shot task-page
eval location.pathname
EOF
```

| command | what it does |
|---|---|
| `nav <path>` | open a page (`/my-work`, `/projects/ORG`, `/tasks/ORG-1`), wait for the app shell |
| `wait <selector>` / `gone <selector>` | wait until it's there / gone (30 s) |
| `click`, `hover <selector>` | mouse on the first match |
| `type <text>` | type into the focused field |
| `press <key>` | `Enter`, `Escape`, `Control+k`, single keys |
| `blur` | take the focus out of fields (single-key shortcuts ignore keys typed in fields) |
| `shot <name> [selector]` | screenshot of the window, or of one element |
| `eval <js expression>` | run in the page, print the result |
| `api <METHOD> <path> [json]` | call the backend as the dev user, print the response |
| `sleep <ms>` | wait |

Options: `--dark`, `--width N`, `--height N` (default 1440×900; the sidebar becomes a
drawer below 768). Selectors are Playwright's: `text=…`, `role=button[name="…"]`, CSS.
On a failure it prints the step, saves `error.png` and exits 1; console errors of the
page are printed at the end.

Flows with loops or checks import the helpers (`openPage`, `shot`, `api`, `APP`):

```bash
bun -e "$(cat <<'EOF'
import { openPage, shot } from "./.claude/skills/run-kapok/driver.mjs"

for (const width of [1440, 900]) {
  const { page, errors, close } = await openPage({ width })
  await page.goto("http://localhost:5173/projects/WEB")
  await page.getByText("SEO-Audit").waitFor()
  const title = await page.locator("thead th", { hasText: "Titel" }).first().boundingBox()
  console.log(width, Math.round(title?.width ?? 0), await shot(page, `web-${width}`), errors)
  await close()
}
EOF
)"
```

Test data: make your own project instead of changing the seeded ones, and archive it
afterwards (nothing is deleted in this app). Its key comes from the name and is in the
response; fill the ids and key into the next steps:

```bash
bun .claude/skills/run-kapok/driver.mjs <<'EOF'
api GET /customers
api POST /projects {"customer_id": "<a customer id>", "name": "Run Skill Test"}
EOF
bun .claude/skills/run-kapok/driver.mjs <<'EOF'
api POST /tasks {"project_id": "<project id>", "title": "Per API"}
nav /projects/<project key>
click role=textbox[name="Neue Aufgabe"]
type Per Oberfläche
press Enter
wait text=Per Oberfläche
shot test-project
api PATCH /projects/<project id> {"archived": true}
EOF
```

Stop (kills `concurrently` with the backend and Vite under it; it filters on the process
name because a command-line match would also match this PowerShell command and kill the
shell running it):

```bash
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='concurrently.exe'\" | Where-Object CommandLine -match 'api,web' | ForEach-Object { taskkill /F /T /PID \$_.ProcessId }"
```

## Run (human path)

`bun run dev`, open http://localhost:5173, Ctrl-C stops both servers.

## Test

```bash
bun run check
```

Runs everything CI runs (ruff, basedpyright, pytest, Biome, tsc, Vitest, i18n, build,
generated-code drift). It fails on uncommitted regenerated files (`openapi.json`,
`src/api/generated`, `resources.d.ts`) even when they're correct: commit, then rerun.

## Gotchas

- **No login in development.** The backend runs every request as the dev user from
  `backend/.env` (`DEV_USER_EMAIL`), so `curl http://localhost:8000/api/...` and the
  driver's `api` just work. The UI is German by default; labels in selectors are German.
- **Never "network idle".** `/api/events` (live updates, SSE) stays open, so Playwright's
  `waitForLoadState("networkidle")` times out. Wait for an element.
- **Lists load after the page.** The heading renders first, task rows are skeletons for
  a moment: wait for a row's text (`wait text=SEO-Audit`), not for the heading.
- **The task page has no `<h1>`.** Its title is an input; wait for
  `role=heading[name="Beschreibung"]`.
- **Dark mode is the app's own setting** (light by default, per browser in localStorage
  `kapok.appearance`), not the system's: `colorScheme: "dark"` alone does nothing.
  The driver's `--dark` sets the setting.
- **`role=…[name="…"]` matches the whole name.** A search result's name is
  "SEO-Audit WEB-5", so `role=option[name="SEO-Audit"]` times out; use a regex,
  `role=option[name=/SEO-Audit/]`. To see the names, print
  `await page.getByRole("dialog").ariaSnapshot()` from a module script.
- **Menus**: dropdown entries are `role=menuitem`; a submenu opens on `hover`.
- **Two servers on one port (Windows).** Vite binds `[::1]:5173` and doesn't notice
  another app on `127.0.0.1:5173`: `localhost:5173` reaches this app, `127.0.0.1:5173`
  the other. The same goes for an old backend left on 8000: it keeps answering, the new
  one's log stays empty. Check what's listening with PowerShell (`netstat` prints its
  status column translated, e.g. `ABHÖREN`, so grepping `LISTENING` finds nothing):
  `powershell -NoProfile -Command "Get-NetTCPConnection -State Listen | Where-Object LocalPort -in 8000,5173"`
- **Database by hand.** There's no API for some things (e.g. deactivating a user). Use
  psql inside the container, where `$POSTGRES_USER` is set (no need to read `.env`):
  `docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d kapok -c "select name, active from users"'`
- **Switching branches** with different migrations: `bun run switch <branch>`, then
  restart `bun run dev`.

## Troubleshooting

- **`GET /users/me → 500`, nothing in the dev log**: an old backend from before a branch
  switch still holds port 8000 and answers with the old code. Find it with
  `Get-NetTCPConnection` (above), stop it, restart `bun run dev`.
- **`strict mode violation: locator('main') resolved to 2 elements`**: the layout nests
  two `<main>`s; take `.first()` in your own scripts (`nav` already does).
- **`Executable doesn't exist at …/chromium-XXXX`** (typically after Dependabot bumped
  `playwright`): each Playwright version expects its own Chromium build, and
  `bun install` doesn't fetch it. Run `bunx playwright install chromium` again.
