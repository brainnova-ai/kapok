// Switches to another branch and migrates the local database to match it: first down to
// the newest migration both branches share (while this branch still has the files to undo
// its own migrations), then up to the other branch's head. Usage: bun run switch <branch>
import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { $ } from "bun"

const root = fileURLToPath(new URL("..", import.meta.url))
const backend = `${root}backend`
const versions = "backend/migrations/versions"

const target = Bun.argv[2]
if (!target) {
  console.error("Usage: bun run switch <branch>")
  process.exit(1)
}

// Untracked files are fine: git switch keeps them, or refuses itself if they'd be overwritten.
if ((await $`git status --porcelain --untracked-files=no`.cwd(root).text()).trim()) {
  console.error("✗ You have uncommitted changes. Commit or stash them first.")
  process.exit(1)
}
// Except new migrations: they'd come along, and Alembic would apply them on the other branch.
const newMigrations = await $`git ls-files --others --exclude-standard ${versions}`.cwd(root).text()
if (newMigrations.trim()) {
  console.error(`✗ You have uncommitted migrations. Commit them first:\n${newMigrations.trim()}`)
  process.exit(1)
}

/** Revision ID → down_revision, from migration file contents (`revision: str = "..."`). */
function parseRevisions(sources: string[]): Map<string, string | null> {
  const revisions = new Map<string, string | null>()
  for (const source of sources) {
    const revision = source.match(/^revision\b.*=\s*"(\w+)"/m)?.[1]
    if (!revision) continue
    const down = source.match(/^down_revision\b.*=\s*(.+)$/m)?.[1]?.trim() ?? "None"
    if (down.startsWith("(") || down.startsWith("[")) {
      throw new Error(`${revision} is a merge migration; this script only handles a single line.`)
    }
    revisions.set(revision, down === "None" ? null : (down.match(/"(\w+)"/)?.[1] ?? null))
  }
  return revisions
}

console.log("• fetching")
await $`git fetch --quiet`.cwd(root).nothrow()

// Like git switch: a local branch if there is one, else the remote one it will track.
const local = await $`git rev-parse --verify --quiet refs/heads/${target}`.cwd(root).quiet().nothrow()
const ref = local.exitCode === 0 ? target : `origin/${target}`
if ((await $`git rev-parse --verify --quiet ${ref}`.cwd(root).quiet().nothrow()).exitCode !== 0) {
  console.error(`✗ No branch "${target}", neither locally nor on origin.`)
  process.exit(1)
}

const here = parseRevisions(
  readdirSync(`${root}${versions}`)
    .filter((name) => name.endsWith(".py"))
    .map((name) => readFileSync(`${root}${versions}/${name}`, "utf8")),
)
const thereFiles = (await $`git ls-tree --name-only ${ref} ${versions}/`.cwd(root).text())
  .split("\n")
  .filter((path) => path.endsWith(".py"))
const there = parseRevisions(
  await Promise.all(thereFiles.map((path) => $`git show ${ref}:${path}`.cwd(root).text())),
)

/** Whether the target branch has this revision with the same history: a rebase can keep a
 *  migration's ID but give it another parent, and then it isn't shared. */
function sameChain(revision: string | null): boolean {
  if (revision === null) return true
  const down = here.get(revision) ?? null
  return there.has(revision) && there.get(revision) === down && sameChain(down)
}

await $`docker compose up -d --wait`.cwd(root).quiet()
const status = await $`uv run alembic current`.cwd(backend).quiet().nothrow()
const output = `${status.stdout}${status.stderr}`
// Alembic fails on a revision it has no file for; that case gets its own message below.
const unknown = output.match(/Can't locate revision identified by '(\w+)'/)?.[1]
if (status.exitCode !== 0 && !unknown) {
  console.error(`✗ Can't read the database's revision:\n${output.trim()}`)
  process.exit(1)
}
const current = unknown ?? status.stdout.toString().match(/^(\w+)/m)?.[1]

if (current && !here.has(current)) {
  console.error(
    `✗ The database is at ${current}, which this branch doesn't have, so it can't be undone ` +
      "from here. Switch (git switch) to the branch that has it and run this again from there.",
  )
  process.exit(1)
}

// The tests start by downgrading their database to base, which fails on the other branch if it's
// at a migration only this branch has. They rebuild it on every run anyway, so empty it here.
// This comes before the dev database's downgrade, so a failure here leaves that one untouched.
const printTestUrl =
  "from kapok.config import get_settings; print(get_settings().test_database_url or '')"
const testDatabaseUrl = (await $`uv run python -c ${printTestUrl}`.cwd(backend).text()).trim()
if (testDatabaseUrl) {
  console.log("• emptying the test database")
  const reset = await $`uv run alembic downgrade base`
    .cwd(backend)
    .env({ ...process.env, DATABASE_URL: testDatabaseUrl })
    .quiet()
    .nothrow()
  if (reset.exitCode !== 0) {
    console.warn(`! Couldn't empty the test database, so the tests may fail on ${target}:`)
    console.warn(`${reset.stdout}${reset.stderr}`.trim())
  }
}

let downgraded = false
if (current) {
  // Walk down from the database's revision until the target branch shares it.
  let shared: string | null = current
  while (shared !== null && !sameChain(shared)) shared = here.get(shared) ?? null
  if (shared !== current) {
    console.log(`• downgrading the database to ${shared ?? "base"}`)
    await $`uv run alembic downgrade ${shared ?? "base"}`.cwd(backend)
    downgraded = true
  }
}

console.log(`• switching to ${target}`)
if ((await $`git switch ${target}`.cwd(root).nothrow()).exitCode !== 0) {
  if (downgraded) {
    console.error("✗ Couldn't switch, so upgrading the database back to this branch's head")
    await $`uv run alembic upgrade head`.cwd(backend)
  }
  process.exit(1)
}
console.log("• syncing dependencies")
await $`uv sync`.cwd(backend).quiet()
await $`bun install`.cwd(root).quiet()
await $`bun install`.cwd(`${root}frontend`).quiet()
console.log("• upgrading the database")
await $`uv run alembic upgrade head`.cwd(backend)
console.log(`\nDone. On ${target}, database at its head.`)
