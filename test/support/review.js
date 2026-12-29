import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
const exec = promisify(execFile)
export async function git(root, ...args) {
  const { stdout } = await exec(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CEILING_DIRECTORIES: root + "/..",
      },
    },
  )
  return stdout.trimEnd()
}
export async function feature(root) {
  const g = (...args) => git(root, ...args)
  await g("init", "-q", "-b", "main")
  await writeFile(join(root, "config.ts"), "export const retries = 1\nexport const timeout = 500\n")
  await g("add", ".")
  await g("commit", "-qm", "base")
  await g("update-ref", "refs/remotes/origin/master", "HEAD")
  await g("switch", "-qc", "feature/retry")
  await writeFile(join(root, "config.ts"), "export const retries = 3\nexport const timeout = 500\n")
  await g("commit", "-qam", "allow retries")
  await writeFile(join(root, "retry.ts"), "export function retry() {\n  return true\n}\n")
  await g("add", "retry.ts")
  await g("commit", "-qm", "implement retries")
  await writeFile(join(root, "config.ts"), "export const retries = 3\nexport const timeout = 1200\n")
  await g("add", "config.ts")
  await writeFile(join(root, "config.ts"), "export const retries = 3\nexport const timeout = 2000\n")
  await writeFile(join(root, "notes.md"), "# Retry notes\n")
}
