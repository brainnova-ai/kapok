// lefthook commit-msg hook: enforce Conventional Commits (https://www.conventionalcommits.org).
// lefthook splits the path at spaces on Windows (quoting {1} doesn't help), and in a git
// worktree it's absolute ("…/My Projects/…/.git/worktrees/…"), so join it back.
const file = Bun.argv.slice(2).join(" ")
if (!file) throw new Error("usage: check-commit-msg.ts <commit-msg-file>")

const subject = (await Bun.file(file).text()).split("\n")[0]?.trim() ?? ""
const types = "feat|fix|chore|docs|refactor|test|perf|build|ci|style|revert"
const conventional = new RegExp(`^(${types})(\\([a-z0-9-]+\\))?!?: \\S.*$`)
// Messages git writes itself (merges, reverts, fixups) are allowed as they are.
const generated = /^(Merge |Revert "|fixup! |squash! |amend! )/

if (!conventional.test(subject) && !generated.test(subject)) {
  console.error(`✗ Commit message is not a Conventional Commit:\n\n  ${subject}\n`)
  console.error(`  Expected: <type>(<optional scope>): <description>`)
  console.error(`  Types: ${types.replaceAll("|", ", ")}`)
  console.error(`  Example: feat(customers): add archive action\n`)
  process.exit(1)
}
