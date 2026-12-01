# kapok

Project management and time tracking for small teams: customers → projects → tasks → subtasks, with a chat on every task, time tracking and billable-hours reports. Built by a six-person team, and used by it every day.

## Features

- **Tasks:** statuses (Not started, In progress, Paused, Done, Closed), assignees, dates, estimates, list, board and Gantt views, saved filters.
- **Chat:** on every task and project, with mentions, replies, reactions, images and file attachments.
- **Time:** timer and timesheet, billable per task, hourly rates per customer or project, budgets, invoiced months locked.
- **Reports:** hours and amounts per customer, project and person; CSV and a PDF hours report, with amounts for the team or hours only for the customer, also for a single task with its subtasks.
- **Team:** planning and workload, absences, a team calendar.
- **Integrations (optional):** Google sign-in, Google Calendar (out-of-office events, booking appointments as time), email notifications and a morning digest, GitHub (pull requests and issues linked to tasks), Claude through MCP.
- Live updates, German and English, light and dark mode.

## Stack

- **Backend:** Python, uv, FastAPI, SQLAlchemy, Alembic, Postgres
- **Frontend:** TypeScript, Bun, Vite, React, TanStack Router and Query, shadcn/ui

## Getting started

Requirements: Docker, [uv](https://docs.astral.sh/uv/), [Bun](https://bun.com).

```sh
bun install      # root tools (concurrently, lefthook)
bun run setup    # env files, dependencies, database, dev user, git hooks
bun run dev      # http://localhost:5173 (API docs: http://localhost:8000/api/docs)
```

Locally there's no sign-in: every request runs as the dev user from `backend/.env`.

Alternatively, run backend and frontend in two terminals (handy when you want to restart one of them on its own):

```sh
docker compose up -d --wait   # Postgres, from the repo root

# terminal 1
cd backend
uv run fastapi dev src/kapok/main.py

# terminal 2
cd frontend
bun run dev
```

## Structure

| Path | What |
| --- | --- |
| `backend/` | FastAPI service |
| `frontend/` | React app |
| `docker-compose.yml` | Local Postgres |
| `Dockerfile` | Production image: the API, the migrations and the built frontend |

## Configuration

All settings are environment variables; `backend/.env.example` lists and explains them. In production, kapok needs a Google OAuth client and a Google Workspace domain for sign-in (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_DOMAIN`, `PUBLIC_URL`); everything else is optional. The first admin is added with `uv run python -m kapok.add_user <email> "<name>" --admin`, everyone else on the People page.

### Optional features

Switched on per installation with an environment variable (off when not set):

- **Jour fixe** (`JOUR_FIXE=true`): a team meeting about several projects is booked in one go, split across the projects ("Jour fixe" in the time dialog, also through Claude). Every new customer project gets a "Jour fixe" task for its share.

### Your own brand

The frontend is built with kapok's own look (Fauli the sloth and the name "kapok"). To use your own name, logo and favicon, add a folder `frontend/brands/<name>/` like `frontend/src/brand/` and build with `BRAND=<name>` (`docker build --build-arg BRAND=<name> .`).

## Contributing

Before pushing, `bun run check` runs everything CI runs. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/). `CLAUDE.md` describes the conventions in detail.

Issues, ideas and pull requests are welcome; for bigger changes, please open an issue first so we can talk it through. By contributing, you agree that your contribution is licensed under the MIT License, like the rest of kapok. Please report security issues privately, as described in [SECURITY.md](SECURITY.md).

## License

kapok is free software under the [MIT License](LICENSE).
