# kapok

Project management and time tracking for small teams. Hierarchy: customer → project → task → subtask (one level). Core features: tasks with status, assignees, dates and chat; time tracking; billable-hours dashboard.

## Stack

- Backend: Python 3.14, uv, FastAPI, SQLAlchemy (async), Alembic, Postgres 18
- Frontend: TypeScript, Bun, Vite, React, TanStack Router + Query, shadcn/ui, react-i18next

## Layout

- `backend/`: FastAPI service
- `frontend/`: React app; kapok's own brand (palette, fonts, Fauli as logo) in `frontend/src/brand/`; other brands go into `frontend/brands/<name>/` (none in this repo)
- `docker-compose.yml`: local Postgres
- `Dockerfile` (repo root context): production image with the API, the migrations and the built frontend

## Commands

Everyday (repo root):

- `bun run setup`: first-time setup (env files with a random DB password, dependencies, Postgres, migrations, dev user, git hooks). Safe to rerun.
- `bun run dev`: Postgres + backend (:8000) + frontend (:5173) with labelled logs; Ctrl-C stops everything
- `bun run switch <branch>`: switch branches with the local DB migrated to match (down to the shared migration first, then up); use it instead of `git switch` when the branches have different migrations. It only handles a single line of migrations, so fix migration conflicts by pointing `down_revision` at the other branch's newest migration, not with `alembic merge`.
- `bun run check`: everything CI checks (backend, frontend, generated-code drift). Run before pushing.

Git hooks (lefthook): pre-commit formats/lints staged files (ruff, Biome) and re-stages them; commit-msg enforces Conventional Commits. CI: `.github/workflows/{backend,frontend,contract}.yml`, each runs only when its files change: on main through a `paths` filter, on pull requests through its `changes` job, which skips the check (a skipped required check counts as passed, so docs-only pull requests can merge). Keep both lists in sync when a workflow starts depending on new files; actions pinned to SHAs; Dependabot updates weekly.

Releases: on main, `release.yml` tells the operator's private repository to build and deploy that commit (only where its GitHub App is set up; forks skip it).

Database (repo root):

- `docker compose up -d --wait`: start Postgres 18 (databases `kapok` and `kapok_test`)
- `docker compose down`: stop (data stays in the `postgres-data` volume; add `-v` to wipe it)

Backend (run in `backend/`):

- `uv run fastapi dev src/kapok/main.py`: dev server with reload (API docs at `/api/docs`)
- `uv run alembic upgrade head`: apply migrations
- `uv run alembic revision --autogenerate -m "<what changed>"`: new migration (review it; enum types need a manual drop in `downgrade`)
- `uv run alembic check`: fails if models and migrations have drifted
- `uv run python -m kapok.seed`: create the local dev user and three fake teammates (idempotent)
- `uv run python -m kapok.add_user <email> "<name>" [--admin]`: let someone sign in with Google (only added people get in; also lets a deactivated person back in, signing out their old browsers). Admins normally do this on the People page (`/people`); the command is for the first admin. In production, run it in the backend container
- `uv run pytest`: tests against `kapok_test`; migrations run down and up first (warnings are errors)
- `uv run ruff format . && uv run ruff check .`: format + lint
- `uv run basedpyright`: type check (strict)
- `uv add <pkg>` / `uv add --dev <pkg>`: add dependencies (never hand-edit versions)

Frontend (run in `frontend/`):

- `bun dev`: Vite dev server on :5173, proxies `/api` to the backend on :8000
- `bun run build`: type check + production build into `dist/`
- `bun run check` / `bun run fix`: Biome lint + format (check only / apply fixes)
- `bun run typecheck`: TypeScript 7 (`tsc -b`)
- `bun run test`: Vitest (happy-dom)
- `bun run i18n:extract`: sync `src/i18n/locales/*/common.json` with the keys used in code (German is primary)
- `bun run i18n:types`: regenerate typed keys (`src/i18n/resources.d.ts`) after changing German texts
- `bun run i18n:check`: fails on keys missing from JSON, missing English translations or hard-coded UI strings
- `bun run api:generate`: export the backend's OpenAPI spec to `openapi.json` and regenerate the client in `src/api/generated/` (run after every API change; both are committed)
- `bun add <pkg>` / `bun add -d <pkg>`: add dependencies; `bunx --bun shadcn@latest add <component>`: add shadcn components

## Backend conventions

- Code is organized by feature: `src/kapok/<feature>/` with `router.py`, `schemas.py`, `models.py`, `service.py` as needed.
- All routes live under `/api`. Config comes only from env vars (`config.py`, `.env.example`); production sets `LOG_FORMAT=json` (`logs.py`; `timing.py` logs each API request's route pattern, status and `duration_ms` as `kapok.requests`, to find slow endpoints) and `STATIC_DIR` (`frontend.py`: paths no route answers get the built frontend, app pages `index.html`).
- `/api/health` needs no sign-in and checks the database (503 otherwise); container health checks use it.
- `GET /api/instance` (no sign-in) tells pages this installation's sign-in domain (`GOOGLE_DOMAIN`), email sender, source code (`SOURCE_URL`, linked in the user menu) and optional features (`JOUR_FIXE`); the frontend reads it with `useInstance()` (`lib/instance.ts`) instead of hard-coding them.
- Tests use `fastapi.testclient.TestClient`, which needs `httpx2` (not `httpx`).
- Models: inherit `IdMixin` (UUIDv7) and `TimestampMixin`; plain `Mapped[datetime]` is always timestamptz (`Base.type_annotation_map`; `Mapped[uuid.UUID]` is native uuid by default, enforced by `tests/test_schema_conventions.py`); tables are plural snake_case; money is integer EUR cents (`*_cents`); archive with `archived_at` instead of deleting. Register new models in `db/models.py` so Alembic sees them.
- Endpoints get the user via `CurrentUser` (`users/deps.py`) and the DB via `SessionDep` (`db/session.py`). Services commit, routers don't.
- Sign-in (`auth/`): Google OpenID Connect (code flow with PKCE), handled entirely by the backend. The callback accepts only verified accounts of `GOOGLE_DOMAIN` that exist and are active in `users`, then sets an HttpOnly session cookie (`user_sessions` stores only its hash; 30 days, extended while used). `CurrentUser` reads that cookie; routes behind it document 401 `auth_required` once in `main.py`. Changes (non-GET `/api` requests) whose `Origin` isn't this host get 403 `auth_origin_invalid` from a middleware (`auth/origin.py`), signed in or not. Locally (`ENV=local`), a request without a session runs as `DEV_USER_EMAIL`, so development needs no Google client. The redirect URI is `<PUBLIC_URL>/api/auth/callback` and must be registered on the OAuth client.
- DB tests use the `session` fixture (rolled back after each test); mark async tests with `pytestmark = pytest.mark.anyio`. API tests use the `client` fixture (test session, runs as the `user` fixture).
- Errors: raise `api_error(status, "<feature>_<problem>")` (`errors.py`) and document it with `responses=error_responses(...)`. The response is `{"detail": {"code": ...}}`; never put UI text in the backend. Every new code needs an entry in the frontend's `src/api/errors.ts` and translations under `errors.*`.
- Files (`files/`): uploads go through `POST /api/files` into `FileStorage`: a folder locally (`backend/uploads/`), the private bucket in production (`FILES_BUCKET`). Without `task_id` only images (checked by content, 10 MB): pasted or dropped into a text, they go into the markdown as `![name](/api/files/<id>)` (`components/imageExtensions.ts`). With `task_id` any file (25 MB) is attached to the task, with `project_id` to the project itself (`features/files/`: listed on the task, and on the project's "Dateien" tab as "Projektdateien" and "Aus Aufgaben"; archived instead of deleted). Links (e.g. Google Drive) are `files` rows with `link_url` and nothing stored (`POST /api/files/links`, https only). `GET /api/files/{id}` checks the sign-in, then serves the file or redirects to a 5-minute signed link; only images and PDFs open in the browser, everything else (and `?download=1`) is saved under its name.
- Customer logos (`customers/favicon.py`): a customer's website brings its icon as the logo, fetched once by the server (public addresses only, checked after each redirect; small size and time limits) and stored like an upload (`customers.logo_file_id`); an uploaded image replaces it and stays. Shown with `CustomerLogo` next to customer names (sidebar, lists, breadcrumb). Tests stand in with `favicon.use_fetcher`.
- Google Calendar (`google_calendar/`): people connect their own calendar (OAuth code flow like sign-in, scope `calendar.events.owned`, refresh token encrypted with `CALENDAR_TOKEN_KEY`). Absence changes call `sync_absence` after commit; it writes out-of-office events (vacation "Urlaub", everything else "Abwesend", never notes) and never fails the change, keeping errors on the connection. The timesheet's appointments (`events.py`, `GET /api/calendar/events`, also Claude's `list_appointments`/`book_appointment`) are read live from Google, never stored (the day plan, `GET /api/workload/days`, takes only how long each day's appointments are, kept in memory for 5 minutes); a booked entry keeps only `calendar_event_id` and `calendar_series_id` (the series' last booked task is suggested next time). Tests stand in for Google with `service.use_api`.
- Email (`mail/`): mentions (after `MENTION_DELAY`, unless read meanwhile) and the morning digest (workdays at each person's `digest_at`, 7:30 by default; once a day, not when away all day; hours still missing on the last workday, due tasks, unread news) go out from the loop in `main.py`, through an SMTP relay as `MAIL_SENDER` (`SMTP_HOST`; STARTTLS, no login, e.g. Google Workspace's relay, which accepts the server's IP address). Only in production; elsewhere they're logged. They follow `email_mentions`/`email_digest` and `notifications_off`; `notifications.emailed_at` and `users.digest_sent_at` are set before sending, so nothing goes out twice. The texts live in `mail/content.py` (de/en, the one place with UI text in the backend). Tests stand in with `sender.use_mailer`.
- GitHub (`github/`): the organization's webhook (`POST /api/github/webhook`, no session, signed with `GITHUB_WEBHOOK_SECRET`; pull requests and pushes) links pull requests, branches and commits naming a task key to the task (`github_links`, shown on the task page). A key in a pull request's title or branch starts the task on opening and sets it Done on merging, only in the name of the kapok user with that GitHub name (`users.github_login`, user menu → GitHub), `via = "github"`. Issues (`github/issues.py`): every issue opened in a repository a project lists (`projects.github_repos`) becomes a task there (a repo several projects share: only in the one whose key the issue names, as a label or `[KEY]` in the title), linked to the issue; closing it sets the task Done ("not planned": Closed), reopening opens it again; in the name of the author/closer, else the project's first owner.
- Live updates: every committed write sends a Postgres NOTIFY with the table name (`events/notify.py`, automatic, no code per feature); `/api/events` streams them as SSE. A new table needs an entry in the frontend's `src/api/liveUpdates.ts` (which query keys it affects; unknown tables refresh everything).
- Claude (MCP): `/api/mcp/` (`mcp/`, personal tokens in `tokens/`; or signing in from Claude via OAuth, `oauth/`, which issues such tokens and only accepts Claude's redirect addresses) offers a few narrow tools that run the services as the token's owner and return only the fields their job needs; changes carry `via = "claude"`. New tools follow that rule.
- Optional features: what only some teams need (like the jour fixe split) sits behind an environment switch in `config.py`, off by default. Its README entry under "Optional features" and a commented line in `.env.example` tell others; `GET /api/instance` tells the pages, which hide it when off; the backend refuses or skips it, and the database keeps its columns either way (one line of migrations).
- Endpoint function names become OpenAPI operationIds and generated hook names (`list_customers` → `useListCustomers`), so name them `<verb>_<noun>` and keep them unique.

## Frontend conventions

- Bun runs everything (`bun --bun`), no Node needed. Tests use happy-dom: jsdom does not work under Bun.
- TypeScript 7 (native compiler): tools that need the TypeScript JS API (typescript-eslint, openapi-typescript) do not work. Biome replaces ESLint + Prettier.
- Routes in `src/routes/` stay thin (file-based TanStack Router; `routeTree.gen.ts` is generated and committed). Page components and their tests live in `src/features/<feature>/`.
- shadcn: Base UI (`@base-ui/react`), style `base-nova`. Components in `src/components/ui/` come from the CLI; style changes go through theme tokens and variants.
- Data fetching via TanStack Query; server state never goes into React state.
- API: use the generated hooks from `src/api/generated/` (orval); never call `fetch` directly. They return the body and throw `ApiError` (`src/api/fetcher.ts`); turn errors into text with `useApiErrorMessage()`. After a mutation, invalidate the affected list query key without awaiting it (`void queryClient.invalidateQueries(...)`): the change is saved once the server answered, and waiting for the lists to reload froze dialogs and fields for seconds. The top bar shows "Speichert …" for every mutation (`components/SaveIndicator.tsx`).
- Forms: TanStack Form + shadcn `Field` components, following `features/customers/CustomerFormDialog.tsx`. The form schema (`customerForm.ts` pattern) takes limits from the generated Zod constants and messages from `t()`; amounts are typed as German text and converted with `parseEuro`.
- i18n keys must be static strings (`t("errors.network")`), never built at runtime: `i18n:extract` deletes keys it can't see.
- Brand: `BRAND` picks the brand folder at build time (`vite.config.ts`, alias `@brand`, `publicDir`): unset is kapok's own (`src/brand/`: Fauli and "kapok", Fauli as favicon), `<name>` is `brands/<name>/` (its own `brand.json`, `brand.ts` and `public/` with `favicon.png` and, for emails, `email/wordmark.png`). `@brand/brand` exports the name, the organization and the wordmark (`src/brand/types.ts`); never import a brand's logos directly. Locally, `BRAND=<name>` in `frontend/.env.local` shows that brand. Emails carry the wordmark only when the built frontend has `email/wordmark.png` (`mail/content.py`).
- Theme: brand tokens (`src/brand/tokens/colors.css`, from the design system) are mapped onto shadcn variables in `src/index.css`. Use utilities like `bg-primary`, `text-heading`, `bg-cta`; no raw colors. Review UI changes on `/dev/theme` (dev only), in light and dark mode (Appearance in the user menu).
- i18n: `useTranslation()` + `t("section.key")`; write German first, then English, then run `i18n:types`. Dev-only pages (`src/features/dev/`) and `src/components/ui/` are excluded from the i18n checks.
- Format dates, amounts (integer cents) and durations (minutes) only via `src/lib/format.ts`.
- Hover texts: `Hint` (`components/Hint.tsx`, shadcn's Tooltip; `whenCut` for the full text of a truncated one), never a native `title`. Icon-only buttons keep their `aria-label`.
- Feedback (`features/feedback/`): "Feedback" in the top bar picks an area of the page and sends it as a task to the project "kapok Feedback" (found by name under any customer; the first feedback creates it under a customer "kapok"). Table rows, cards, dialogs and tabs are named on their own (heading, first value, columns); mark other areas worth naming with `data-feedback="<key>"` and, without a heading or `aria-label`, `data-feedback-label={t(...)}`.

## Rules

- **Versions:** never pick package, runtime, image or action versions from memory. Let `uv add` / `bun add` resolve the latest, or check the official release source before pinning.
- **i18n:** every UI string goes through translation keys; add both `de` and `en`. German uses informal "du". German is the default.
- **Formatting:** dates, times and amounts always use `de-DE` formatting (EUR only), regardless of UI language.
- **Design:** use the brand tokens (`src/brand/tokens/`). Light and dark mode (tokens redefined under `.dark` in `src/index.css`). Compact density for lists and tables.
- **Components:** always use a shadcn/ui component (added via the shadcn CLI) when one exists. Hand-roll as little as possible; brand styling goes into theme tokens and variants, not custom components.
- **Domain:** billable is set per task, defaulting from the project. Statuses are global: Not started, In progress, Paused, Done, Closed. Paused means work stopped for now (waiting on the customer, an internal answer or simply later) and still counts as open; Done means the work was done; Closed means finished without doing it (obsolete, cancelled, duplicate). Both count as finished. Time on a task starts it: a "Not started" or "Paused" task goes to "In progress" when time lands on it, and so does its parent when not started yet (`tasks.service.mark_started`). Everyone sees everything; roles are admin/member only. An entry is billed at its hours rounded to two decimals times its saved rate, rounded to cents (`entry_value_cents` in the backend, `entryAmountCents` in the frontend); totals add up these per-entry amounts, so reports, CSV and hours report agree. A changed customer or project rate applies to new time; admins can apply it to earlier time too (`rates/`), never in invoiced (locked) months. A task's category (Sales, R&D …, kept by admins in `categories/`) is apart from billable and only for the team's own reports: never shown to customers. A jour fixe (meeting) is split across projects in one go, only where `JOUR_FIXE` is on (`config.py`, shown to pages by `GET /api/instance`; off: no "Jour fixe" tasks for new projects, no button, no switch on the task, no Claude tool, the booking answers 404) ("Jour fixe" in the time dialog, `POST /api/time-entries/jour-fixe`): shares onto tasks with `jour_fixe`: per project the newest open retainer's (its "Jour fixe" subtask: a new top-level task with "Retainer" in its title, or the next of a repeating one, gets it automatically; copied along with the retainer) and the project's own "Jour fixe" (every customer project gets one when created); a finished retainer's is no longer offered. The rest goes onto a chosen one (Intern's).
- **Commits:** Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).
