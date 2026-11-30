// Fails if regenerating files changed anything (modified or new files), e.g. when the
// backend API changed but the frontend client was not regenerated and committed.
import { $ } from "bun"

const paths = Bun.argv.slice(2)
const status = (await $`git status --porcelain -- ${paths}`.text()).trim()

if (status) {
  console.error("✗ Generated files are out of date. Run the generators and commit the result:\n")
  console.error(status)
  process.exit(1)
}
console.log("✓ Generated files are up to date")
