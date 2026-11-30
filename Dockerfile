# The production image: the API plus the built frontend, which the API serves (STATIC_DIR).
# The same image runs the migrations (`alembic upgrade head`, e.g. as a one-off service).
# Build from the repo root: docker build -t kapok .

# Frontend: static files from `bun run build` (frontend/dist). Same Bun as package.json.
FROM oven/bun:1.4.5-slim AS frontend
WORKDIR /app/frontend

# Dependencies first, so they are cached separately from app code.
COPY frontend/package.json frontend/bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

COPY frontend/ ./
# The brand folder to build with (frontend/vite.config.ts): empty for kapok's own look,
# `<name>` for frontend/brands/<name>/.
ARG BRAND=""
RUN BRAND="$BRAND" bun run build

# Backend: install dependencies and the app into /app/.venv with uv.
FROM ghcr.io/astral-sh/uv:0.13.10 AS uv
FROM python:3.14.10-slim-trixie AS backend

COPY --from=uv /uv /bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never

WORKDIR /app

RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=backend/uv.lock,target=uv.lock \
    --mount=type=bind,source=backend/pyproject.toml,target=pyproject.toml \
    uv sync --locked --no-install-project --no-dev

COPY backend/pyproject.toml backend/uv.lock ./
COPY backend/src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --no-editable

# Runtime: the virtualenv, what `alembic upgrade head` reads ([tool.alembic] in
# pyproject.toml, migrations/) and the frontend. No uv, no Bun; files belong to root, so
# the app (a non-root user) can't change its own code.
FROM python:3.14.10-slim-trixie

RUN useradd --system --uid 1001 --no-create-home app
WORKDIR /app

COPY --from=backend /app/.venv /app/.venv
COPY backend/pyproject.toml ./
COPY backend/migrations ./migrations
COPY --from=frontend /app/frontend/dist ./static

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8000 \
    STATIC_DIR=/app/static

USER app
EXPOSE 8000

CMD ["sh", "-c", "exec uvicorn kapok.main:app --host 0.0.0.0 --port ${PORT}"]
