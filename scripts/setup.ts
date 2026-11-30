// First-time setup: env files, dependencies, database, migrations, dev user.
// Safe to run again; existing .env files are never overwritten.
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { $ } from "bun"

// fileURLToPath, not .pathname: on Windows that gives "/C:/..." with %20 for spaces.
const root = fileURLToPath(new URL("..", import.meta.url))

async function createEnvFiles() {
  const rootEnv = `${root}.env`
  const backendEnv = `${root}backend/.env`
  if (existsSync(rootEnv) && existsSync(backendEnv)) {
    console.log("• .env files exist, keeping them")
    return
  }
  if (existsSync(rootEnv) !== existsSync(backendEnv)) {
    throw new Error(
      "Only one of .env and backend/.env exists. They share the Postgres password; " +
        "delete the other one or copy the password over by hand.",
    )
  }
  const password = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64url")
  for (const [example, target] of [
    [`${root}.env.example`, rootEnv],
    [`${root}backend/.env.example`, backendEnv],
  ] as const) {
    const content = await Bun.file(example).text()
    await Bun.write(target, content.replaceAll("change-me", password))
  }
  console.log("• created .env and backend/.env with a random Postgres password")
}

await createEnvFiles()
console.log("• installing dependencies")
await $`bun install`.cwd(root)
await $`uv sync`.cwd(`${root}backend`)
await $`bun install`.cwd(`${root}frontend`)
console.log("• starting Postgres")
await $`docker compose up -d --wait`.cwd(root)
console.log("• migrating and seeding")
await $`uv run alembic upgrade head`.cwd(`${root}backend`)
await $`uv run python -m kapok.seed`.cwd(`${root}backend`)
console.log("\nDone. Start everything with: bun run dev")
